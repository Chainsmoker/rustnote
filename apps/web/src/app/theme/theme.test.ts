import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { setPrefersDark } from "../../test/setup";
import {
  parseThemePreference,
  readStoredPreference,
  resolveTheme,
  THEME_STORAGE_KEY,
  writeStoredPreference,
  type ThemePreference,
} from "./theme";

describe("theme preference", () => {
  it("falls back to system for unknown values", () => {
    expect(parseThemePreference("dark")).toBe("dark");
    expect(parseThemePreference("purple")).toBe("system");
    expect(parseThemePreference(null)).toBe("system");
  });

  it("resolves system against the OS setting", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("survives storage that throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(readStoredPreference(throwing)).toBe("system");
    expect(writeStoredPreference(throwing, "dark")).toBe(false);
    expect(writeStoredPreference(null, "dark")).toBe(false);
  });
});

describe("theme-init.js (pre-paint script)", () => {
  const script = readFileSync(
    resolve(import.meta.dirname, "../../../public/theme-init.js"),
    "utf8",
  );

  it("uses the same storage key", () => {
    expect(script).toContain(`"${THEME_STORAGE_KEY}"`);
  });

  const cases: Array<[stored: string | null, systemDark: boolean]> = [
    [null, false],
    [null, true],
    ["system", true],
    ["light", true],
    ["dark", false],
    ["garbage", true],
  ];

  it.each(cases)("stored=%s systemDark=%s matches resolveTheme", (stored, systemDark) => {
    if (stored !== null) window.localStorage.setItem(THEME_STORAGE_KEY, stored);
    setPrefersDark(systemDark);
    new Function(script)();
    const expected = resolveTheme(parseThemePreference(stored) as ThemePreference, systemDark);
    expect(document.documentElement.getAttribute("data-theme")).toBe(expected);
    expect(document.documentElement.style.colorScheme).toBe(expected);
  });
});
