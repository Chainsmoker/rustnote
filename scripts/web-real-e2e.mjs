/* global document, window */
// Real end-to-end walkthrough of the web app: Chromium (Playwright) runs the production build of
// apps/web on http://localhost:4173 against the real Rust Worker under `wrangler dev` (local
// D1/R2, isolated temporary state, port 8792). It covers the cookie session (HttpOnly, CSRF),
// Notes autosave, Projects/tasks, Boards, Calendar, Files upload, Settings (storage, export, API
// keys, MCP, change password) and drives the real `workspace-mcp` binary with an API key created
// in the UI. Fails on uncaught page errors. Nothing is deployed.
// Usage: node scripts/web-real-e2e.mjs [path-to-workspace-mcp]
// Needs Chromium (`pnpm --filter @workspace-app/web exec playwright install chromium`).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const web = join(root, "apps/web");
const mcpBinary = resolve(process.argv[2] ?? join(root, "target/release/workspace-mcp"));
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const state = mkdtempSync(join(tmpdir(), "workspace-web-real-"));
const apiPort = 8792;
const api = `http://localhost:${apiPort}`;
const app = "http://localhost:4173";
const config = join(root, "deploy/cloudflare/wrangler.jsonc");
const email = "walkthrough@example.com";
const password = "correct-horse-battery-1";
const newPassword = "a-brand-new-passphrase-42";
const children = [];

function cleanup() {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  rmSync(state, { recursive: true, force: true });
}
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(143));

async function waitFor(url, attempts, delayMs) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error(`${url} did not come up`);
}

function step(name) {
  console.log(`- ${name}`);
}

/** Minimal MCP stdio client (newline-delimited JSON-RPC) for the real binary. */
async function mcpSession(env, run) {
  const proc = spawn(mcpBinary, [], { env: { PATH: process.env.PATH, ...env }, stdio: "pipe" });
  const pending = new Map();
  let buffer = "";
  let nextId = 1;
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        const message = JSON.parse(line);
        pending.get(message.id)?.(message);
      }
    }
  });
  const request = (method, params) =>
    new Promise((resolveReply, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`mcp timeout: ${method}`)), 30_000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        resolveReply(message);
      });
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  try {
    await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "web-real-e2e", version: "0" },
    });
    proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
    const call = async (name, args = {}) => {
      const reply = await request("tools/call", { name, arguments: args });
      assert.ok(!reply.error, `${name}: ${JSON.stringify(reply.error)}`);
      assert.notEqual(reply.result.isError, true, `${name}: ${JSON.stringify(reply.result)}`);
      return reply.result.structuredContent;
    };
    const tools = (await request("tools/list", {})).result.tools.length;
    return await run({ call, tools });
  } finally {
    proc.stdin.end();
    proc.kill("SIGTERM");
  }
}

let exitCode = 0;
let browser;
try {
  assert.ok(
    existsSync(mcpBinary),
    `missing ${mcpBinary}; run: cargo build -p workspace-mcp --release`,
  );
  const common = ["--local", "--persist-to", state, "--config", config];
  const migrate = spawnSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", ...common], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(migrate.status, 0, migrate.stderr);
  children.push(
    spawn("npx", ["wrangler", "dev", ...common, "--ip", "127.0.0.1", "--port", String(apiPort)], {
      cwd: root,
      stdio: "ignore",
      detached: true,
    }),
  );
  await waitFor(`${api}/api/v1/health`, 320, 1500);
  const boot = await fetch(`${api}/api/v1/auth/bootstrap`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, display_name: "Walkthrough" }),
  });
  assert.equal(boot.status, 201);

  const dist = join(state, "dist");
  const build = spawnSync("pnpm", ["exec", "vite", "build", "--outDir", dist, "--emptyOutDir"], {
    cwd: web,
    encoding: "utf8",
    env: { ...process.env, VITE_API_BASE_URL: api },
  });
  assert.equal(build.status, 0, build.stderr + build.stdout);
  children.push(
    spawn("pnpm", ["exec", "vite", "preview", "--outDir", dist, "--port", "4173", "--strictPort"], {
      cwd: web,
      stdio: "ignore",
      detached: true,
    }),
  );
  await waitFor(`${app}/`, 60, 500);

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const failedApiCalls = [];
  page.on("response", (response) => {
    if (response.url().startsWith(api) && response.status() >= 400) {
      failedApiCalls.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });
  const sessionCookie = async () =>
    (await context.cookies(`${api}/api/v1/`)).find((c) => c.name === "ws_session");

  step("sign in: HttpOnly cookie session, no token visible to scripts");
  await page.goto(`${app}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/notes");
  const cookie = await sessionCookie();
  assert.ok(cookie?.httpOnly, "HttpOnly session cookie");
  assert.equal(cookie.sameSite, "Lax");
  assert.equal(await page.evaluate(() => document.cookie), "");
  const storage = await page.evaluate(() =>
    JSON.stringify({ s: { ...window.sessionStorage }, l: { ...window.localStorage } }),
  );
  assert.ok(!storage.includes(cookie.value), "token must not be in web storage");

  step("notes: create, edit Markdown, autosave, reload");
  await page.getByRole("button", { name: "New note", exact: true }).first().click();
  const title = page.getByRole("textbox", { name: "Note title" });
  await title.fill("Field notes");
  await title.press("Enter");
  await page.getByText("Notes / Field notes").waitFor();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  const body =
    "## Observations\n\nSynced through the real Worker. #field-notes\n\nSee [[Written by the agent]].";
  await page.getByRole("textbox", { name: "Markdown" }).fill(body);
  await page.getByText("Synced", { exact: true }).waitFor();
  assert.match(page.url(), /\/notes\/[0-9a-f-]{36}$/, "an open note has its own URL");
  const noteUrl = page.url();
  await page.reload();
  assert.equal(page.url(), noteUrl, "the note URL survives a reload");
  await page.getByRole("textbox", { name: "Note title" }).waitFor();
  assert.equal(await page.getByRole("textbox", { name: "Note title" }).inputValue(), "Field notes");
  const stored = await page.evaluate(async (base) => {
    const me = await (await fetch(`${base}/api/v1/auth/me`, { credentials: "include" })).json();
    const ws = me.workspaces[0].id;
    const list = await (
      await fetch(`${base}/api/v1/workspaces/${ws}/notes`, { credentials: "include" })
    ).json();
    const note = await (
      await fetch(`${base}/api/v1/workspaces/${ws}/notes/${list.notes[0].id}`, {
        credentials: "include",
      })
    ).json();
    return { ws, title: note.title, body: note.body_md };
  }, api);
  assert.equal(stored.title, "Field notes");
  assert.equal(stored.body, body, "autosaved body persisted in D1");

  step("projects: create project and a dated task, move it to Done, reload");
  const today = new Date();
  const due = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(
    today.getDate(),
  ).padStart(2, "0")}`;
  await page.goto(`${app}/projects`);
  await page.getByRole("button", { name: "Create project" }).first().click();
  const projectDialog = page.getByRole("dialog", { name: "New project" });
  await projectDialog.getByRole("textbox", { name: "Project name" }).fill("Launch Plan");
  await projectDialog.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]+$/);
  const projectUrl = page.url();
  await page.getByRole("button", { name: "Add task to To do" }).click();
  const taskDialog = page.getByRole("dialog", { name: "New task" });
  await taskDialog.getByRole("textbox", { name: "Title" }).fill("Ship the beta");
  await taskDialog.getByLabel("Due date").fill(due);
  await taskDialog.getByLabel("Tags").fill("launch");
  await taskDialog.getByRole("button", { name: "Create task" }).click();
  await page.getByRole("button", { name: "Ship the beta" }).click();
  const editTask = page.getByRole("dialog", { name: "Task details" });
  await editTask.getByRole("combobox", { name: "Status" }).selectOption({ label: "Done" });
  await editTask.getByRole("button", { name: "Save changes" }).click();
  await page.reload();
  await page
    .getByRole("region", { name: "Done", exact: true })
    .getByRole("button", { name: "Ship the beta" })
    .waitFor();

  step("calendar: the task appears on its due date");
  await page.goto(`${app}/calendar`);
  const dueCell = page.getByRole("button", { name: new RegExp(`, 1 task$`) });
  await dueCell.first().waitFor();
  await dueCell.first().click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Ship the beta/ })
    .click();
  await page.getByRole("link", { name: "Open in project" }).click();
  await page.waitForURL(projectUrl);

  step("my tasks, task URL, search and tags against the real API");
  await page.goto(`${app}/tasks`);
  assert.equal(
    await page.getByRole("link", { name: "Ship the beta" }).count(),
    0,
    "done is hidden",
  );
  await page.getByRole("checkbox", { name: "Show completed" }).check();
  await page
    .getByRole("list", { name: "Today" })
    .getByRole("link", { name: "Ship the beta" })
    .click();
  await page.waitForURL(new RegExp(`${projectUrl}/tasks/[0-9a-f-]{36}$`));
  await page.reload();
  const deepDialog = page.getByRole("dialog", { name: "Task details" });
  await deepDialog.waitFor();
  assert.equal(
    await deepDialog.getByRole("textbox", { name: "Title", exact: true }).inputValue(),
    "Ship the beta",
  );
  await page.goBack();
  await deepDialog.waitFor({ state: "hidden" });
  await page.goto(`${app}/search?q=real+worker`);
  await page
    .getByRole("list", { name: "Notes" })
    .getByRole("link", { name: "Field notes" })
    .waitFor();
  await page.goto(`${app}/search?q=ship`);
  await page
    .getByRole("list", { name: "Tasks" })
    .getByRole("link", { name: "Ship the beta" })
    .waitFor();
  await page.goto(`${app}/`);
  await page.getByRole("heading", { level: 1, name: "Home" }).waitFor();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Command" }).fill("launch");
  await page
    .getByRole("option", { name: /Launch Plan/ })
    .first()
    .click();
  await page.waitForURL(projectUrl);
  await page.goto(`${app}/tags`);
  const tagList = page.getByRole("list", { name: "All tags" });
  await tagList.getByRole("link", { name: "#launch" }).waitFor();
  await tagList.getByRole("link", { name: "#field-notes" }).click();
  await page
    .getByRole("list", { name: "Notes" })
    .getByRole("link", { name: "Field notes" })
    .waitFor();

  step("files: upload to R2, reload");
  await page.goto(`${app}/files`);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  await (
    await chooser
  ).setFiles({
    name: "runbook.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Runbook\n\nRestart the worker.\n"),
  });
  await page.getByRole("main").getByText("runbook.md").first().waitFor();
  await page.reload();
  await page.getByRole("main").getByText("runbook.md").first().waitFor();

  step("settings: storage stats against the quota, ZIP export");
  await page.goto(`${app}/settings?section=storage`);
  await page.getByText("1 notes (0 in trash) · 0 folders").waitFor();
  await page.getByText("1 projects (0 in trash)").waitFor();
  await page.getByText(/^1 active \(0 in trash\) · \d+ B of 1 GB$/).waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export workspace (.zip)" }).click();
  assert.match((await download).suggestedFilename(), /^workspace-export-.*\.zip$/);

  step("settings: MCP section and an API key created in the UI");
  await page.goto(`${app}/settings?section=mcp`);
  const mcpTools = page.getByRole("list", { name: "MCP tools" }).getByRole("listitem");
  await mcpTools.nth(15).waitFor();
  assert.equal(await mcpTools.count(), 16);
  await page.goto(`${app}/settings?section=api`);
  await page.getByRole("button", { name: "Create API key" }).click();
  const keyDialog = page.getByRole("dialog", { name: "Create API key" });
  await keyDialog.getByRole("textbox", { name: "Key name" }).fill("Walkthrough agent");
  await keyDialog.getByRole("combobox", { name: "Permissions" }).selectOption("read_write");
  await keyDialog.getByRole("button", { name: "Create API key" }).click();
  const apiKey = await page.getByRole("textbox", { name: "New API key token" }).inputValue();
  assert.match(apiKey, /^wsk_/);

  step("mcp: the real workspace-mcp binary works with that key");
  await mcpSession(
    { WORKSPACE_API_URL: api, WORKSPACE_ID: stored.ws, WORKSPACE_API_KEY: apiKey },
    async ({ call, tools }) => {
      assert.equal(tools, 16);
      const notes = await call("list_notes");
      assert.equal(notes.notes[0].title, "Field notes");
      const found = await call("search_notes", { query: "real worker" });
      assert.match(found.notes[0].snippet, /real Worker/);
      const projects = await call("list_projects");
      assert.equal(projects.projects[0].name, "Launch Plan");
      const files = await call("list_files", { query: "runbook" });
      const file = await call("get_file", { file_id: files.files[0].id });
      assert.match(file.content, /Restart the worker/);
      await call("create_note", { title: "Written by the agent", body_md: "Hello from MCP" });
    },
  );
  await page.goto(`${app}/search?q=Written+by+the+agent`);
  await page
    .getByRole("list", { name: "Notes" })
    .getByRole("link", { name: "Written by the agent" })
    .click();
  await page.getByRole("textbox", { name: "Note title" }).waitFor();
  // The agent's note is the target of [[Written by the agent]] in "Field notes": a real backlink.
  await page
    .getByRole("list", { name: "Notes linking here" })
    .getByRole("button", { name: "Field notes" })
    .waitFor();

  step("security: a write without the CSRF header is rejected");
  const forged = await page.evaluate(
    async ({ base, ws }) =>
      (
        await fetch(`${base}/api/v1/workspaces/${ws}/notes`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: "forged" }),
        })
      ).status,
    { base: api, ws: stored.ws },
  );
  assert.equal(forged, 403);

  step("account: signed-in devices list, sign another device out from the UI");
  const otherDevice = await (
    await fetch(`${api}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, device_name: "Firefox on Linux" }),
    })
  ).json();
  await page.goto(`${app}/settings?section=account`);
  const devices = page.getByRole("list", { name: "Signed-in devices" });
  await devices.getByRole("listitem").nth(1).waitFor();
  const thisDevice = devices.getByRole("listitem").filter({ hasText: "This device" });
  assert.equal(await thisDevice.count(), 1);
  assert.match(await thisDevice.innerText(), /on Linux/, "the browser names this device");
  await page.getByRole("button", { name: "Sign out Firefox on Linux" }).click();
  await devices.getByText("Firefox on Linux").waitFor({ state: "detached" });
  const stillValid = await fetch(`${api}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${otherDevice.token}` },
  });
  assert.equal(stillValid.status, 401, "the other device was really signed out by the API");

  step("account: change password with the current one, sign out, sign in again");
  await page.goto(`${app}/settings?section=account`);
  const form = page.getByRole("form", { name: "Change password" });
  await form.getByLabel("Current password").fill(password);
  await form.getByLabel("New password", { exact: true }).fill(newPassword);
  await form.getByLabel("Confirm new password").fill(newPassword);
  await form.getByRole("button", { name: "Update password" }).click();
  await form.getByRole("status").filter({ hasText: "Password updated" }).waitFor();
  await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
  await page.waitForFunction(() => !document.querySelector(".settings-profile button"));
  assert.equal(await sessionCookie(), undefined, "sign out clears the cookie");
  await page.goto(`${app}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("alert").waitFor();
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/notes");

  assert.deepEqual(pageErrors, [], "no uncaught errors in the page");
  const unexpected = failedApiCalls.filter(
    (entry) => !/^403 POST .*\/notes$/.test(entry) && !/^401 POST .*\/auth\/login$/.test(entry),
  );
  assert.deepEqual(unexpected, [], "only the deliberate 403 (CSRF) and 401 (old password)");
  console.log("web real e2e passed: every page against the real Worker, MCP with a UI-made key");
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  await browser?.close();
  cleanup();
  process.exit(exitCode);
}
