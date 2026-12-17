import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  installApiHarness,
  signInOnLoginPage,
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
} from "./api-harness";

test("allows only superusers to create accounts from Settings, and lets new members sign in on /login", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/settings?section=account");
  await expect(page.getByRole("heading", { name: "Ada Lovelace" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Manage accounts" })).toBeVisible();

  await page.getByRole("button", { name: "Create account" }).click();
  const dialog = page.getByRole("dialog", { name: "Create account" });
  await dialog.getByLabel("Display name").fill("Grace Hopper");
  await dialog.getByLabel("Email").fill("grace@example.com");
  await dialog.getByLabel("Temporary password").fill("compiler-design-1952");
  await dialog.getByRole("button", { name: "Create account" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("grace@example.com")).toBeVisible();

  // Sign out and sign in as the newly provisioned member on /login.
  await page.getByRole("button", { name: "Sign out" }).click();
  await signInOnLoginPage(page, "grace@example.com", "compiler-design-1952");

  // Regular members cannot see or access superuser account creation in Settings.
  await page.goto("/settings?section=account");
  await expect(page.getByRole("heading", { name: "Grace Hopper" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Manage accounts" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
});

test("shows real MCP server setup for the signed-in workspace in Settings", async ({ page }) => {
  await page.goto("/settings?section=mcp");
  await expect(
    page.getByText("Sign in to get the connection settings for this workspace."),
  ).toBeVisible();

  await installApiHarness(page);
  await signInOnLoginPage(page);
  await page.goto("/settings");
  const navigation = page.getByRole("navigation", { name: "Settings sections" });
  await navigation.getByRole("link", { name: "MCP", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Local MCP server" })).toBeVisible();
  const config = page.getByRole("textbox", { name: "MCP client configuration" });
  await expect(config).toHaveValue(/"command": "workspace-mcp"/);
  await expect(config).toHaveValue(/"WORKSPACE_ID": "[0-9a-f-]{36}"/);
  await expect(config).toHaveValue(/"WORKSPACE_MCP_READ_ONLY": "1"/);
  // The snippet never contains a secret, only a placeholder.
  await expect(config).not.toHaveValue(/wsk_/);

  const tools = page.getByRole("list", { name: "MCP tools" });
  await expect(tools.getByRole("listitem")).toHaveCount(16);
  await expect(tools.getByText("Hidden", { exact: true })).toHaveCount(7);

  await page.getByRole("checkbox", { name: /Read-only tools/ }).uncheck();
  await expect(config).not.toHaveValue(/WORKSPACE_MCP_READ_ONLY/);
  await expect(tools.getByText("Writes data", { exact: true })).toHaveCount(7);

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }
});

test("creates, uses, persists, and revokes scoped workspace API keys in Settings", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  await page.goto("/settings?section=api");
  await expect(page.getByRole("heading", { name: "Workspace API keys" })).toBeVisible();
  await expect(page.getByText("No API keys yet")).toBeVisible();

  await page.getByRole("button", { name: "Create API key" }).click();
  const createDialog = page.getByRole("dialog", { name: "Create API key" });
  await createDialog.getByRole("textbox", { name: "Key name" }).fill("Reports reader");
  await createDialog.getByRole("combobox", { name: "Permissions" }).selectOption("read");
  await createDialog.getByRole("button", { name: "Create API key" }).click();
  await expect(createDialog).toBeHidden();

  const tokenInput = page.getByRole("textbox", { name: "New API key token" });
  await expect(tokenInput).toBeVisible();
  const rawToken = await tokenInput.inputValue();
  expect(rawToken).toMatch(/^wsk_/);

  const row = page.getByRole("listitem").filter({ hasText: "Reports reader" });
  await expect(row.getByText("Read only", { exact: true })).toBeVisible();

  // The web session token is not readable by page scripts (HttpOnly cookie, no storage).
  const stored = await page.evaluate(() => ({
    session: { ...window.sessionStorage },
    local: { ...window.localStorage },
  }));
  expect(JSON.stringify(stored)).not.toMatch(/tok-|csrf-|workspace\.auth\.token/);

  // Verify the newly issued read-only token works for GET and blocks writes with 403.
  const scopeCheck = await page.evaluate(async (tok) => {
    const apiBase = "http://localhost:8787";
    // The browser session is an HttpOnly cookie: scripts only ever name it, never read it.
    const meRes = await fetch(`${apiBase}/api/v1/auth/me`, { credentials: "include" });
    const me = (await meRes.json()) as { workspaces: Array<{ id: string }> };
    const wsId = me.workspaces[0]?.id ?? "";
    const readRes = await fetch(`${apiBase}/api/v1/workspaces/${wsId}/notes/snapshot`, {
      headers: { Authorization: `Bearer ${tok}` },
    });
    const writeRes = await fetch(`${apiBase}/api/v1/workspaces/${wsId}/notes`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${tok}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Blocked write" }),
    });
    return { readStatus: readRes.status, writeStatus: writeRes.status };
  }, rawToken);
  expect(scopeCheck).toEqual({ readStatus: 200, writeStatus: 403 });

  // Reloading keeps the key in the list, hides the one-time token banner.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "New API key token" })).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ hasText: "Reports reader" })).toBeVisible();

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // Revoke the key and verify removal persists across reload.
  await page.getByRole("button", { name: "Revoke API key: Reports reader" }).click();
  await page
    .getByRole("dialog", { name: "Revoke API key" })
    .getByRole("button", { name: "Revoke key" })
    .click();
  await expect(page.getByText("No API keys yet")).toBeVisible();

  await page.reload();
  await expect(page.getByText("No API keys yet")).toBeVisible();
});

test("shows storage stats, exports workspace ZIP, and previews/applies ZIP import in Settings", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  // Seed one note and one project so storage stats and export are non-empty.
  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const titleInput = page.getByRole("textbox", { name: "Note title" });
  await titleInput.fill("Backup Note");
  await titleInput.press("Enter");
  await expect(page.getByText("Notes / Backup Note")).toBeVisible();

  await page.goto("/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const projDialog = page.getByRole("dialog", { name: "New project" });
  await projDialog.getByRole("textbox", { name: "Project name" }).fill("Backup Project");
  await projDialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/projects\/.+/);

  await page.goto("/settings?section=storage");
  await expect(page.getByRole("heading", { name: "Workspace storage" })).toBeVisible();
  await expect(page.getByText("Connected · Cloudflare D1 + R2")).toBeVisible();
  await expect(page.getByText("1 notes (0 in trash) · 0 folders")).toBeVisible();
  await expect(page.getByText("1 projects (0 in trash)")).toBeVisible();

  // Export workspace ZIP and re-import it with preview + confirmation.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export workspace (.zip)" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^workspace-export-.*\.zip$/);
  const zipPath = await download.path();
  expect(zipPath).toBeTruthy();

  // Chromium omits disk-backed file bytes from intercepted multipart bodies,
  // so upload the downloaded archive as an in-memory buffer instead of a path.
  await page.getByLabel("Choose ZIP archive to import").setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/zip",
    buffer: await readFile(zipPath ?? ""),
  });
  const preview = page.getByRole("region", { name: "Import preview" });
  await expect(preview).toBeVisible();
  await expect(preview).toContainText("1 notes, 1 projects");

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  await preview.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText(/Import complete:/)).toBeVisible();
  await expect(page.getByText("2 notes (0 in trash) · 0 folders")).toBeVisible();
  await expect(page.getByText("2 projects (0 in trash)")).toBeVisible();
});

test("changes the password with the current one and signs in with the new password", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);
  await page.goto("/settings?section=account");
  const form = page.getByRole("form", { name: "Change password" });
  const newPassword = "a-brand-new-passphrase-42";

  // Client-side checks run before any request.
  await form.getByLabel("Current password").fill(TEST_ADMIN_PASSWORD);
  await form.getByLabel("New password", { exact: true }).fill(newPassword);
  await form.getByLabel("Confirm new password").fill(`${newPassword}x`);
  await form.getByRole("button", { name: "Update password" }).click();
  await expect(form.getByRole("alert")).toHaveText("The new passwords do not match.");

  // A wrong current password is rejected by the API.
  await form.getByLabel("Current password").fill("not-my-password-1");
  await form.getByLabel("Confirm new password").fill(newPassword);
  await form.getByRole("button", { name: "Update password" }).click();
  await expect(form.getByRole("alert")).toHaveText("The current password is incorrect.");

  await form.getByLabel("Current password").fill(TEST_ADMIN_PASSWORD);
  await form.getByRole("button", { name: "Update password" }).click();
  await expect(form.getByRole("status")).toHaveText("Password updated.");
  await expect(form.getByLabel("Current password")).toHaveValue("");

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  // The session stays valid; after signing out only the new password works.
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await page.goto("/login");
  await page.getByLabel("Email").fill(TEST_ADMIN_EMAIL);
  await page.getByLabel("Password").fill(TEST_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
});

test("lists signed-in devices, marks this one, signs another out and refreshes after a password change", async ({
  page,
}) => {
  await installApiHarness(page);
  await signInOnLoginPage(page);

  // A second device signs in with a bearer token (it does not touch this browser's cookie).
  await page.evaluate(
    async ({ email, password }) => {
      await fetch("http://localhost:8787/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, device_name: "Firefox on Linux" }),
      });
    },
    { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
  );

  await page.goto("/settings?section=account");
  const devices = page.getByRole("list", { name: "Signed-in devices" });
  await expect(devices.getByRole("listitem")).toHaveCount(2);
  const mine = devices.getByRole("listitem").filter({ hasText: "This device" });
  await expect(mine).toHaveCount(1);
  await expect(mine.getByRole("button")).toHaveCount(0);

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const axeResults = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axeResults.violations).toEqual([]);
  }

  await page.getByRole("button", { name: "Sign out Firefox on Linux" }).click();
  await expect(devices.getByRole("listitem")).toHaveCount(1);
  await expect(devices.getByText("Firefox on Linux")).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "Signed out Firefox on Linux." }),
  ).toHaveCount(1);

  // Changing the password signs the other devices out and the list follows.
  await page.evaluate(
    async ({ email, password }) => {
      await fetch("http://localhost:8787/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, device_name: "Edge on Windows" }),
      });
    },
    { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
  );
  await page.reload();
  await expect(devices.getByRole("listitem")).toHaveCount(2);
  const form = page.getByRole("form", { name: "Change password" });
  await form.getByLabel("Current password").fill(TEST_ADMIN_PASSWORD);
  await form.getByLabel("New password", { exact: true }).fill("another-long-passphrase-9");
  await form.getByLabel("Confirm new password").fill("another-long-passphrase-9");
  await form.getByRole("button", { name: "Update password" }).click();
  await expect(form.getByRole("status")).toContainText("1 other session was signed out");
  await expect(devices.getByRole("listitem")).toHaveCount(1);
});
