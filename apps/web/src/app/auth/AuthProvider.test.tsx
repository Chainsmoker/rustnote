import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AuthSessionResponse, MeResponse, WorkspaceApiClient } from "@workspace-app/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider, resolveApiBaseUrl, useAuth, type AuthMode } from "./AuthProvider";

const account = {
  id: "a1",
  email: "ada@example.com",
  display_name: "Ada",
  role: "admin" as const,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const session = {
  id: "s1",
  account_id: "a1",
  device_name: "Web client",
  created_at: "2026-01-01T00:00:00Z",
  expires_at: "2026-01-31T00:00:00Z",
  revoked_at: null,
};

function fakeApi() {
  const api = {
    login: vi.fn<WorkspaceApiClient["login"]>(),
    logout: vi.fn<WorkspaceApiClient["logout"]>().mockResolvedValue(undefined),
    me: vi.fn<WorkspaceApiClient["me"]>(),
  };
  return { api, client: api as unknown as WorkspaceApiClient };
}

function Probe() {
  const auth = useAuth();
  return (
    <div>
      <p data-testid="status">{auth.status}</p>
      <button onClick={() => void auth.login({ email: "ada@example.com", password: "pw" })}>
        login
      </button>
      <button onClick={() => void auth.logout()}>logout</button>
    </div>
  );
}

function mount(client: WorkspaceApiClient, mode: AuthMode) {
  return render(
    <AuthProvider api={client} mode={mode}>
      <Probe />
    </AuthProvider>,
  );
}

describe("AuthProvider", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  afterEach(() => vi.restoreAllMocks());

  it("cookie mode never persists a token and restores the session from the cookie", async () => {
    const { api, client } = fakeApi();
    const login: AuthSessionResponse = {
      account,
      session,
      workspaces: [],
      token: null,
      csrf_token: "csrf-1",
    };
    api.login.mockResolvedValue(login);
    const user = userEvent.setup();

    mount(client, "cookie");
    // A fresh visitor has no hint, so no /auth/me round trip.
    expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated");
    expect(api.me).not.toHaveBeenCalled();

    await user.click(screen.getByText("login"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(api.login).toHaveBeenCalledWith(
      expect.objectContaining({ session_transport: "cookie" }),
    );
    // Nothing credential-like is stored where scripts could read it later.
    expect(window.sessionStorage.length).toBe(0);
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("csrf-1");

    await user.click(screen.getByText("logout"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"));
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem("workspace.auth.signed-in")).toBeNull();
  });

  it("cookie mode asks the API who is signed in when a previous visit left a hint", async () => {
    window.localStorage.setItem("workspace.auth.signed-in", "1");
    const { api, client } = fakeApi();
    const me: MeResponse = { account, session, workspaces: [], csrf_token: "csrf-2" };
    api.me.mockResolvedValue(me);

    mount(client, "cookie");
    expect(screen.getByTestId("status")).toHaveTextContent("loading");
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
  });

  it("cookie mode signs out and clears the hint when the cookie session expired", async () => {
    window.localStorage.setItem("workspace.auth.signed-in", "1");
    const { api, client } = fakeApi();
    api.me.mockRejectedValue(new Error("401"));

    mount(client, "cookie");
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"));
    expect(window.localStorage.getItem("workspace.auth.signed-in")).toBeNull();
  });

  it("token mode keeps the bearer token in sessionStorage for the native shell", async () => {
    const { api, client } = fakeApi();
    api.login.mockResolvedValue({
      account,
      session,
      workspaces: [],
      token: "bearer-1",
      csrf_token: null,
    });
    const user = userEvent.setup();

    mount(client, "token");
    await user.click(screen.getByText("login"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"));
    expect(api.login).toHaveBeenCalledWith(expect.objectContaining({ session_transport: "token" }));
    expect(window.sessionStorage.getItem("workspace.auth.token")).toBe("bearer-1");
  });
});

describe("resolveApiBaseUrl", () => {
  it("keeps the local API on the page's own loopback host so the session cookie stays same-site", () => {
    expect(resolveApiBaseUrl(undefined, "localhost")).toBe("http://localhost:8787");
    expect(resolveApiBaseUrl(undefined, "127.0.0.1")).toBe("http://127.0.0.1:8787");
    expect(resolveApiBaseUrl(undefined, "tauri.localhost")).toBe("http://127.0.0.1:8787");
  });

  it("prefers VITE_API_BASE_URL, including an empty value for same-origin deployments", () => {
    expect(resolveApiBaseUrl("https://api.example.com", "localhost")).toBe(
      "https://api.example.com",
    );
    expect(resolveApiBaseUrl("", "localhost")).toBe("");
  });
});
