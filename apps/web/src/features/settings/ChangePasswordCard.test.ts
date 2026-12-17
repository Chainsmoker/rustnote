import { describe, expect, it } from "vitest";
import { validatePasswordChange } from "./ChangePasswordCard";

describe("validatePasswordChange", () => {
  const current = "current-password-1";
  const next = "brand-new-password-2";

  it("accepts a valid, different, confirmed password", () => {
    expect(validatePasswordChange(current, next, next)).toBeNull();
  });

  it("explains each problem before calling the API", () => {
    expect(validatePasswordChange("", next, next)).toMatch(/current password/);
    expect(validatePasswordChange(current, "short", "short")).toMatch(/at least 12/);
    expect(validatePasswordChange(current, "x".repeat(129), "x".repeat(129))).toMatch(
      /at most 128/,
    );
    expect(validatePasswordChange(current, current, current)).toMatch(/differ/);
    expect(validatePasswordChange(current, next, `${next}!`)).toMatch(/do not match/);
  });

  it("counts characters, not bytes", () => {
    const unicode = "ñ".repeat(12);
    expect(validatePasswordChange(current, unicode, unicode)).toBeNull();
  });
});
