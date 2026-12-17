import { createBrowserAdapter } from "./browser";
import type { PlatformAdapter } from "./types";

export type { PlatformAdapter, PlatformKind, RuntimeInfo } from "./types";
export { PlatformContractError } from "./types";
export { createBrowserAdapter, type BrowserAdapterOptions } from "./browser";
export { createNativeAdapter, parseRuntimeInfoDto, type InvokeFn } from "./native";

/**
 * True inside a Tauri v2 WebView. Tauri sets `globalThis.isTauri`; this is
 * the same check `@tauri-apps/api/core#isTauri` performs, done here without
 * importing Tauri code into the browser bundle.
 */
export function isNativeHost(scope: object = globalThis): boolean {
  return (scope as { isTauri?: unknown }).isTauri === true;
}

export interface CreatePlatformOptions {
  appVersion: string;
}

/**
 * Selects the host capability adapter once at startup.
 * There is deliberately no fallback: a native host never silently degrades to
 * browser host detection.
 */
export async function createPlatformAdapter(
  options: CreatePlatformOptions,
): Promise<PlatformAdapter> {
  if (isNativeHost()) {
    // Loaded on demand so the web build does not ship Tauri code.
    const [{ invoke }, { createNativeAdapter }] = await Promise.all([
      import("@tauri-apps/api/core"),
      import("./native"),
    ]);
    return createNativeAdapter(invoke);
  }
  return createBrowserAdapter(options);
}
