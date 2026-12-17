/**
 * Theme preference logic. Pure functions, shared by the React provider and
 * mirrored by public/theme-init.js (which runs before React loads).
 */

export const THEME_STORAGE_KEY = "workspace.theme";
export const THEME_PREFERENCES = ["system", "light", "dark"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = "light" | "dark";

export function parseThemePreference(value: unknown): ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference)
    ? (value as ThemePreference)
    : "system";
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

/** Returns localStorage, or null where access throws (privacy modes). */
export function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStoredPreference(storage: Pick<Storage, "getItem"> | null): ThemePreference {
  try {
    return parseThemePreference(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

/** Persists the preference. Returns false if storage is unavailable or full. */
export function writeStoredPreference(
  storage: Pick<Storage, "setItem"> | null,
  preference: ThemePreference,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

export function applyResolvedTheme(root: HTMLElement, theme: ResolvedTheme): void {
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
}
