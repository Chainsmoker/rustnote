/** Which host the shared UI is running in. */
export type PlatformKind = "browser" | "native";

/** Facts about the running host, shown in Settings and used for diagnostics. */
export interface RuntimeInfo {
  kind: PlatformKind;
  appVersion: string;
  /** Operating system reported by the native shell; `null` in the browser. */
  os: string | null;
  /** CPU architecture reported by the native shell; `null` in the browser. */
  arch: string | null;
  /**
   * Domain contract version reported by the native shell, or `null` in the
   * browser (where backend API contract info comes from `/api/v1/health`).
   */
  coreContractVersion: string | null;
}

/**
 * Typed boundary for host-specific OS/runtime capabilities.
 *
 * Backend data and authentication go through `@workspace-app/sdk` (`/api/v1`)
 * on every platform; `PlatformAdapter` stays thin for native OS features
 * (host diagnostics, window lifecycle, and later secure storage / file dialogs).
 */
export interface PlatformAdapter {
  readonly kind: PlatformKind;
  getRuntimeInfo(): Promise<RuntimeInfo>;
}

/** Raised when a host returns data that does not match the contract. */
export class PlatformContractError extends Error {
  override readonly name = "PlatformContractError";
}
