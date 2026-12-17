import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Parses tokens.css and checks WCAG 2.2 contrast for the pairs the UI uses.
 * Text needs 4.5:1 (AA); form-control boundaries and focus need 3:1.
 */
const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

function tokensFor(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  const block = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const entries = [...block.matchAll(/--ws-([\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(
    (m) => [m[1] ?? "", (m[2] ?? "").toLowerCase()] as const,
  );
  return Object.fromEntries(entries);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r = 0, g = 0, b = 0] = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const themes = {
  light: tokensFor(':root[data-theme="light"]'),
  dark: tokensFor(':root[data-theme="dark"]'),
};

const backgrounds = ["bg", "sidebar", "surface", "raised"] as const;

describe.each(Object.entries(themes))("%s theme tokens", (_name, t) => {
  it("defines every semantic token", () => {
    for (const key of [...backgrounds, "fg", "muted", "accent", "primary", "on-primary"]) {
      expect(t[key], key).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it.each(["fg", "muted", "accent", "success", "warning", "danger"])(
    "%s text meets 4.5:1 on every surface",
    (fg) => {
      for (const bg of backgrounds) {
        expect(contrast(t[fg] ?? "", t[bg] ?? ""), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("text on the selected (accent-subtle) row meets 4.5:1", () => {
    for (const fg of ["fg", "muted", "accent"]) {
      expect(contrast(t[fg] ?? "", t["accent-subtle"] ?? "")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("primary button label meets 4.5:1", () => {
    expect(contrast(t["on-primary"] ?? "", t.primary ?? "")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t["on-primary"] ?? "", t["primary-hover"] ?? "")).toBeGreaterThanOrEqual(4.5);
  });

  it("control borders and focus ring meet 3:1", () => {
    for (const bg of backgrounds) {
      expect(contrast(t["border-strong"] ?? "", t[bg] ?? "")).toBeGreaterThanOrEqual(3);
      expect(contrast(t.accent ?? "", t[bg] ?? "")).toBeGreaterThanOrEqual(3);
    }
  });
});

it("OS-preference fallback mirrors the dark theme", () => {
  const fallback = tokensFor(":root:not([data-theme])");
  expect(fallback).toEqual(themes.dark);
});
