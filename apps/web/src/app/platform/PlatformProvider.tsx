import type { PlatformAdapter, RuntimeInfo } from "@workspace-app/platform";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

const PlatformContext = createContext<PlatformAdapter | null>(null);

/** Provides the single platform adapter chosen at startup (see main.tsx). */
export function PlatformProvider({
  adapter,
  children,
}: {
  adapter: PlatformAdapter;
  children: ReactNode;
}) {
  return <PlatformContext value={adapter}>{children}</PlatformContext>;
}

export function usePlatform(): PlatformAdapter {
  const adapter = useContext(PlatformContext);
  if (!adapter) throw new Error("usePlatform must be used inside <PlatformProvider>");
  return adapter;
}

export type RuntimeInfoState =
  | { status: "loading" }
  | { status: "ready"; info: RuntimeInfo }
  | { status: "error"; message: string };

export function useRuntimeInfo(): { state: RuntimeInfoState; retry: () => void } {
  const adapter = usePlatform();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<RuntimeInfoState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    adapter.getRuntimeInfo().then(
      (info) => {
        if (!cancelled) setState({ status: "ready", info });
      },
      (error: unknown) => {
        if (!cancelled) {
          setState({
            status: "error",
            message: error instanceof Error ? error.message : "Unknown error",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [adapter, attempt]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { state, retry };
}
