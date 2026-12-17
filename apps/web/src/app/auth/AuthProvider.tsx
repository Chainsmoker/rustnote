import { isNativeHost } from "@workspace-app/platform";
import {
  createApiClient,
  type AccountDto,
  type LoginInput,
  type SessionInfoDto,
  type WorkspaceApiClient,
  type WorkspaceDto,
} from "@workspace-app/sdk";
import { describeDevice } from "./device-name";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

/** Bearer-mode only (native shell, scripts): the session token for this tab. */
const SESSION_TOKEN_KEY = "workspace.auth.token";
/**
 * Cookie mode: a non-secret hint that this browser signed in before, so a fresh
 * visitor does not make a pointless `/auth/me` request. It carries no credential.
 */
const SIGNED_IN_HINT_KEY = "workspace.auth.signed-in";

/**
 * `cookie`: the browser keeps the session in an `HttpOnly` cookie that scripts
 * cannot read; state-changing requests carry a CSRF token held only in memory.
 * `token`: bearer token (the native shell, whose origin is cross-site to the API).
 */
export type AuthMode = "cookie" | "token";

export function defaultAuthMode(): AuthMode {
  const configured = import.meta.env.VITE_AUTH_MODE as string | undefined;
  if (configured === "cookie" || configured === "token") return configured;
  return isNativeHost() ? "token" : "cookie";
}
/**
 * `VITE_API_BASE_URL` when set. Otherwise the local Worker on the same loopback host as the
 * page: `localhost` and `127.0.0.1` are different sites, and the session cookie
 * (`SameSite=Lax`) is only sent when the SPA and the API share a site.
 */
export function resolveApiBaseUrl(configured: string | undefined, hostname: string): string {
  if (configured !== undefined) return configured;
  return `http://${hostname === "localhost" ? "localhost" : "127.0.0.1"}:8787`;
}

export const DEFAULT_API_BASE_URL = resolveApiBaseUrl(
  import.meta.env.VITE_API_BASE_URL as string | undefined,
  typeof window === "undefined" ? "" : window.location.hostname,
);

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  api: WorkspaceApiClient;
  status: AuthStatus;
  account: AccountDto | null;
  isAdmin: boolean;
  session: SessionInfoDto | null;
  workspaces: WorkspaceDto[];
  workspace: WorkspaceDto | null;
  login: (input: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_TOKEN_KEY);
  } catch {
    return null;
  }
}

function readSignedInHint(): boolean {
  try {
    return window.localStorage.getItem(SIGNED_IN_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSignedInHint(signedIn: boolean): void {
  try {
    if (signedIn) {
      window.localStorage.setItem(SIGNED_IN_HINT_KEY, "1");
    } else {
      window.localStorage.removeItem(SIGNED_IN_HINT_KEY);
    }
  } catch {
    // Storage may be disabled in restricted browsing contexts.
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Storage may be disabled in restricted browsing contexts.
  }
}

export function AuthProvider({
  api: injectedApi,
  mode = defaultAuthMode(),
  children,
}: {
  api?: WorkspaceApiClient | undefined;
  mode?: AuthMode;
  children: ReactNode;
}) {
  const cookieMode = mode === "cookie";
  const [token, setToken] = useState<string | null>(() => (cookieMode ? null : readStoredToken()));
  // Held in memory only: it is useless without the HttpOnly cookie, but never persisted.
  const [csrfToken, setCsrfToken] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatus>(() =>
    (cookieMode ? readSignedInHint() : readStoredToken()) ? "loading" : "unauthenticated",
  );
  const [account, setAccount] = useState<AccountDto | null>(null);
  const [session, setSession] = useState<SessionInfoDto | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDto[]>([]);

  const api = useMemo(
    () =>
      injectedApi ??
      createApiClient({
        baseUrl: DEFAULT_API_BASE_URL,
        getToken: () => token,
        ...(cookieMode ? { useCookies: true, getCsrfToken: () => csrfToken } : {}),
      }),
    [injectedApi, token, cookieMode, csrfToken],
  );

  const clearSession = useCallback(() => {
    writeStoredToken(null);
    writeSignedInHint(false);
    setCsrfToken(null);
    setToken(null);
    setAccount(null);
    setSession(null);
    setWorkspaces([]);
    setStatus("unauthenticated");
  }, []);

  useEffect(() => {
    if (status !== "loading" || (!cookieMode && !token)) return;
    let cancelled = false;
    (async () => {
      try {
        const me = await api.me();
        if (cancelled) return;
        setCsrfToken(me.csrf_token);
        setAccount(me.account);
        setSession(me.session);
        setWorkspaces(me.workspaces);
        setStatus("authenticated");
      } catch {
        if (!cancelled) clearSession();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, token, status, cookieMode, clearSession]);

  const login = useCallback(
    async (input: LoginInput) => {
      const res = await api.login({
        device_name: describeDevice(navigator.userAgent, isNativeHost()),
        ...input,
        session_transport: cookieMode ? "cookie" : "token",
      });
      setCsrfToken(res.csrf_token);
      if (cookieMode) {
        writeSignedInHint(true);
      } else {
        writeStoredToken(res.token);
        setToken(res.token);
      }
      setAccount(res.account);
      setSession(res.session);
      setWorkspaces(res.workspaces);
      setStatus("authenticated");
    },
    [api, cookieMode],
  );

  const logout = useCallback(async () => {
    try {
      if (cookieMode || token) {
        await api.logout();
      }
    } catch {
      // Clear local session state even if the remote session already expired.
    } finally {
      clearSession();
    }
  }, [api, token, cookieMode, clearSession]);

  const workspace = workspaces[0] ?? null;
  const isAdmin = account?.role === "admin";

  const value = useMemo<AuthContextValue>(
    () => ({
      api,
      status,
      account,
      isAdmin,
      session,
      workspaces,
      workspace,
      login,
      logout,
    }),
    [api, status, account, isAdmin, session, workspaces, workspace, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
