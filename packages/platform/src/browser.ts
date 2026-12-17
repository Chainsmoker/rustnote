import type { PlatformAdapter, RuntimeInfo } from "./types";

export interface BrowserAdapterOptions {
  appVersion: string;
}

/** Adapter for the web browser host (no native OS shell). */
export function createBrowserAdapter({ appVersion }: BrowserAdapterOptions): PlatformAdapter {
  const info: RuntimeInfo = {
    kind: "browser",
    appVersion,
    os: null,
    arch: null,
    coreContractVersion: null,
  };
  return {
    kind: "browser",
    getRuntimeInfo: () => Promise.resolve({ ...info }),
  };
}
