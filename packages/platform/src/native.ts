import { PlatformContractError, type PlatformAdapter, type RuntimeInfo } from "./types";

/** Minimal shape of Tauri's `invoke`, injected so the adapter is testable. */
export type InvokeFn = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** Wire format of the `runtime_info` command (see tests/fixtures/contract). */
interface RuntimeInfoDto {
  app_version: string;
  os: string;
  arch: string;
  core_contract_version: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

/** Validates untrusted IPC output instead of trusting a type assertion. */
export function parseRuntimeInfoDto(value: unknown): RuntimeInfo {
  if (typeof value !== "object" || value === null) {
    throw new PlatformContractError("runtime_info: expected an object");
  }
  const dto = value as Partial<Record<keyof RuntimeInfoDto, unknown>>;
  const fields = ["app_version", "os", "arch", "core_contract_version"] as const;
  for (const field of fields) {
    if (!isNonEmptyString(dto[field])) {
      throw new PlatformContractError(`runtime_info: invalid field "${field}"`);
    }
  }
  const valid = dto as RuntimeInfoDto;
  return {
    kind: "native",
    appVersion: valid.app_version,
    os: valid.os,
    arch: valid.arch,
    coreContractVersion: valid.core_contract_version,
  };
}

/** Thin native capability adapter for the Tauri desktop shell. */
export function createNativeAdapter(invoke: InvokeFn): PlatformAdapter {
  return {
    kind: "native",
    async getRuntimeInfo() {
      return parseRuntimeInfoDto(await invoke<unknown>("runtime_info"));
    },
  };
}
