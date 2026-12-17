import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createBrowserAdapter,
  createNativeAdapter,
  isNativeHost,
  parseRuntimeInfoDto,
  PlatformContractError,
} from "./index";

const fixture: unknown = JSON.parse(
  readFileSync(
    new URL("../../../tests/fixtures/contract/runtime-info.v1.json", import.meta.url),
    "utf8",
  ),
);

describe("isNativeHost", () => {
  it("is true only when Tauri marks the global scope", () => {
    expect(isNativeHost({ isTauri: true })).toBe(true);
    expect(isNativeHost({})).toBe(false);
    expect(isNativeHost({ isTauri: "true" })).toBe(false);
  });
});

describe("browser adapter", () => {
  it("reports the browser host cleanly", async () => {
    const info = await createBrowserAdapter({ appVersion: "1.2.3" }).getRuntimeInfo();
    expect(info).toEqual({
      kind: "browser",
      appVersion: "1.2.3",
      os: null,
      arch: null,
      coreContractVersion: null,
    });
  });
});

describe("native adapter", () => {
  it("parses the shared runtime_info contract fixture", async () => {
    const invoke = vi.fn().mockResolvedValue(fixture);
    const info = await createNativeAdapter(invoke).getRuntimeInfo();
    expect(invoke).toHaveBeenCalledWith("runtime_info");
    expect(info).toEqual({
      kind: "native",
      appVersion: "0.0.0",
      os: "linux",
      arch: "x86_64",
      coreContractVersion: "0.1.0",
    });
  });

  it.each([null, "text", {}, { app_version: "1", os: "linux", arch: "x86_64" }])(
    "rejects malformed IPC payload %#",
    (payload) => {
      expect(() => parseRuntimeInfoDto(payload)).toThrow(PlatformContractError);
    },
  );

  it("propagates IPC failures", async () => {
    const invoke = vi.fn().mockRejectedValue(new Error("ipc down"));
    await expect(createNativeAdapter(invoke).getRuntimeInfo()).rejects.toThrow("ipc down");
  });
});
