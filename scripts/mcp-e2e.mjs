// End-to-end test: the real `workspace-mcp` binary talking MCP over stdio to the
// real Rust Worker running under `wrangler dev` with an isolated local D1/R2 state.
// Usage: node scripts/mcp-e2e.mjs <path-to-workspace-mcp> [port]
// Requires npx (wrangler is fetched like in `just dev-cloudflare`) and worker-build; nothing is deployed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = process.argv[2];
const port = Number(process.argv[3] ?? 8791);
if (!binary) {
  console.error("usage: node scripts/mcp-e2e.mjs <path-to-workspace-mcp> [port]");
  process.exit(2);
}

const root = resolve(import.meta.dirname, "..");
const config = join(root, "deploy/cloudflare/wrangler.jsonc");
const state = mkdtempSync(join(tmpdir(), "workspace-mcp-e2e-"));
const base = `http://127.0.0.1:${port}`;
let wrangler;

function cleanup() {
  try {
    // wrangler runs workerd as a child: stop the whole process group.
    if (wrangler?.pid) process.kill(-wrangler.pid, "SIGTERM");
  } catch {
    // already gone
  }
  rmSync(state, { recursive: true, force: true });
}
process.on("exit", cleanup);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

async function api(path, { token, method = "GET", body, form } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

/** Like `api` but returns the status instead of asserting success. */
async function raw(path, { token, method = "GET", body, headers: extra = {} } = {}) {
  const headers = { Accept: "application/json", ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

async function startWorker() {
  const common = ["--local", "--persist-to", state, "--config", config];
  const migrate = spawnSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", ...common], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(migrate.status, 0, `migrations failed:\n${migrate.stdout}\n${migrate.stderr}`);
  wrangler = spawn(
    "npx",
    ["wrangler", "dev", ...common, "--ip", "127.0.0.1", "--port", String(port)],
    { cwd: root, stdio: ["ignore", "ignore", "pipe"], detached: true },
  );
  let stderr = "";
  wrangler.stderr.on("data", (chunk) => (stderr += chunk));
  const deadline = Date.now() + 8 * 60_000; // first run compiles the Worker to WASM
  while (Date.now() < deadline) {
    if (wrangler.exitCode !== null) throw new Error(`wrangler exited early:\n${stderr}`);
    try {
      if ((await fetch(`${base}/api/v1/health`)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Worker did not become healthy:\n${stderr}`);
}

/** Minimal MCP stdio client (newline-delimited JSON-RPC). */
class McpClient {
  constructor(env) {
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = "";
    this.proc = spawn(binary, [], { env: { PATH: process.env.PATH, ...env }, stdio: "pipe" });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let newline;
      while ((newline = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, newline).trim();
        this.buffer = this.buffer.slice(newline + 1);
        if (!line) continue;
        const message = JSON.parse(line);
        this.pending.get(message.id)?.(message);
      }
    });
  }

  request(method, params) {
    const id = this.nextId++;
    const reply = new Promise((resolveReply, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 30_000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        resolveReply(message);
      });
    });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return reply;
  }

  async start() {
    const init = await this.request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "mcp-e2e", version: "0" },
    });
    assert.equal(init.result.serverInfo.name, "workspace-mcp");
    this.proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
  }

  async tools() {
    const reply = await this.request("tools/list", {});
    return reply.result.tools.map((tool) => tool.name).sort();
  }

  /** Returns `{ isError, body }`; protocol-level errors are thrown. */
  async call(name, args = {}) {
    const reply = await this.request("tools/call", { name, arguments: args });
    assert.ok(!reply.error, `${name}: protocol error ${JSON.stringify(reply.error)}`);
    return { isError: reply.result.isError === true, body: reply.result.structuredContent };
  }

  async ok(name, args) {
    const result = await this.call(name, args);
    assert.equal(result.isError, false, `${name} failed: ${JSON.stringify(result.body)}`);
    return result.body;
  }

  close() {
    this.proc.stdin.end();
    this.proc.kill("SIGTERM");
  }
}

try {
  await startWorker();

  const boot = await api("/auth/bootstrap", {
    method: "POST",
    body: {
      email: "mcp-e2e@example.com",
      password: "correct-horse-battery-1",
      display_name: "MCP E2E",
    },
  });
  const session = boot.token;
  const workspaceId = boot.workspaces[0].id;
  const ws = (path) => `/workspaces/${workspaceId}${path}`;

  const project = await api(ws("/projects"), {
    token: session,
    method: "POST",
    body: { name: "E2E Project", key: "E2E" },
  });
  const projectId = project.project.id;
  const doneColumn = project.columns.find((c) => c.category === "done").id;

  const form = new FormData();
  form.append(
    "file",
    new Blob(["# Runbook\nrestart the worker"], { type: "text/markdown" }),
    "runbook.md",
  );
  form.append("folder_id", "");
  const uploaded = await api(ws("/files"), { token: session, method: "POST", form });
  const fileId = uploaded.id ?? uploaded.file?.id;
  assert.ok(fileId, `unexpected upload response ${JSON.stringify(uploaded)}`);

  const makeKey = async (scope) =>
    (await api(ws("/api-keys"), { token: session, method: "POST", body: { name: scope, scope } }))
      .token;
  const rwKey = await makeKey("read_write");
  const roKey = await makeKey("read");

  const env = (key, extra = {}) => ({
    WORKSPACE_API_URL: base,
    WORKSPACE_ID: workspaceId,
    WORKSPACE_API_KEY: key,
    ...extra,
  });

  // ---- read/write key: every tool group against the real API
  const rw = new McpClient(env(rwKey));
  await rw.start();
  assert.equal((await rw.tools()).length, 16);

  const folder = await rw.ok("create_folder", { name: "Agent notes" });
  const note = await rw.ok("create_note", {
    title: "Release checklist",
    body_md: "Verify the rollout is green",
    folder_id: folder.id,
  });
  assert.equal((await rw.ok("list_folders")).folders[0].name, "Agent notes");
  assert.equal((await rw.ok("list_notes", { folder_id: folder.id })).notes[0].id, note.id);
  const found = await rw.ok("search_notes", { query: "ROLLOUT" });
  assert.equal(found.notes[0].snippet, "Verify the rollout is green");

  const stale = await rw.call("update_note", {
    note_id: note.id,
    expected_revision: note.revision + 5,
    body_md: "lost update",
  });
  assert.equal(stale.isError, true);
  assert.equal(stale.body.error, "conflict");
  assert.equal(stale.body.status, 409);
  assert.match(stale.body.message, /current revision/);
  const updated = await rw.ok("update_note", {
    note_id: note.id,
    expected_revision: note.revision,
    body_md: "Verify the rollout is green\nAnd notify the team",
    clear_folder: true,
  });
  assert.equal(updated.folder_id, null);
  assert.equal(updated.revision, note.revision + 1);

  const task = await rw.ok("create_task", {
    project_id: projectId,
    title: "Cut release",
    priority: "high",
    due_date: "2027-02-01",
  });
  const subtask = await rw.ok("add_subtask", {
    project_id: projectId,
    task_id: task.id,
    title: "Tag the build",
  });
  const doneSub = await rw.ok("update_subtask", {
    project_id: projectId,
    task_id: task.id,
    subtask_id: subtask.id,
    done: true,
  });
  assert.equal(doneSub.done, true);
  const moved = await rw.ok("update_task", {
    project_id: projectId,
    task_id: task.id,
    column_id: doneColumn,
    clear_due_date: true,
  });
  assert.equal(moved.column_id, doneColumn);
  assert.equal(moved.due_date, null);
  const fetched = await rw.ok("get_task", { project_id: projectId, task_id: task.id });
  assert.equal(fetched.subtasks[0].done, true);
  const detail = await rw.ok("get_project", { project_id: projectId });
  assert.equal(detail.task_counts.done, 1);
  assert.equal((await rw.ok("list_projects")).projects[0].key, "E2E");

  const files = await rw.ok("list_files", { query: "runbook" });
  assert.equal(files.files[0].id, fileId);
  const file = await rw.ok("get_file", { file_id: fileId });
  assert.match(file.content, /restart the worker/);
  rw.close();

  // ---- read-only key: reads work, the API refuses writes (403)
  const ro = new McpClient(env(roKey));
  await ro.start();
  assert.equal((await ro.ok("list_projects")).projects.length, 1);
  const denied = await ro.call("create_task", { project_id: projectId, title: "nope" });
  assert.equal(denied.isError, true);
  assert.equal(denied.body.status, 403);
  ro.close();

  // ---- read-only mode: write tools are not even listed
  const hidden = new McpClient(env(rwKey, { WORKSPACE_MCP_READ_ONLY: "1" }));
  await hidden.start();
  assert.equal((await hidden.tools()).length, 9);
  hidden.close();

  // ---- invalid key
  const bogus = new McpClient(env("wsk_bogus"));
  await bogus.start();
  const unauthorized = await bogus.call("list_projects");
  assert.equal(unauthorized.isError, true);
  assert.equal(unauthorized.body.status, 401);
  bogus.close();

  // ---- API behavior the MCP tools rely on, checked directly against the Worker
  const listed = await api(ws("/notes?limit=1"), { token: session });
  assert.equal(listed.notes.length, 1);
  assert.equal(listed.notes[0].body_md, undefined, "listing must not include bodies");
  const twoNotes = await api(ws("/notes"), {
    token: session,
    method: "POST",
    body: { title: "Second note" },
  });
  assert.ok(twoNotes.id);
  assert.equal((await api(ws("/notes?limit=1"), { token: session })).has_more, true);
  assert.equal((await raw(ws("/notes?limit=0"), { token: session })).status, 400);
  assert.equal((await raw(ws("/notes?folder_id=nope"), { token: session })).status, 400);

  const current = (await api(ws(`/notes/${twoNotes.id}`), { token: session })).revision;
  const guarded = await raw(ws(`/notes/${twoNotes.id}`), {
    token: session,
    method: "PATCH",
    body: { title: "Stale write", expected_revision: current + 3 },
  });
  assert.equal(guarded.status, 409);
  assert.equal(guarded.body.current_revision, current);
  const accepted = await raw(ws(`/notes/${twoNotes.id}`), {
    token: session,
    method: "PATCH",
    body: { title: "Fresh write", expected_revision: current },
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.revision, current + 1);

  const stats = await api(ws("/storage/stats"), { token: session });
  assert.equal(stats.max_files_bytes, 1_000_000_000);

  // ---- browser session: HttpOnly cookie + CSRF (what apps/web uses)
  const webOrigin = "http://localhost:5173";
  const login = await raw("/auth/login", {
    method: "POST",
    body: {
      email: "mcp-e2e@example.com",
      password: "correct-horse-battery-1",
      session_transport: "cookie",
    },
    headers: { Origin: webOrigin },
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.token, null, "cookie sessions must not expose the token to scripts");
  assert.ok(login.body.csrf_token, "cookie sessions return a CSRF token");
  const setCookie = login.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /^ws_session=[A-Za-z0-9_.-]+;/);
  for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/api/v1", "Max-Age="]) {
    assert.ok(setCookie.includes(attribute), `Set-Cookie lacks ${attribute}: ${setCookie}`);
  }
  assert.equal(login.headers.get("access-control-allow-credentials"), "true");
  assert.equal(login.headers.get("access-control-allow-origin"), webOrigin);
  const cookie = setCookie.split(";")[0];
  const csrf = login.body.csrf_token;
  const cookieWs = login.body.workspaces[0].id;

  const meCookie = await raw("/auth/me", { headers: { Cookie: cookie, Origin: webOrigin } });
  assert.equal(meCookie.status, 200);
  assert.equal(meCookie.body.csrf_token, csrf, "me re-issues the same CSRF token for the cookie");
  const cookieNotes = `/workspaces/${cookieWs}/notes`;
  const newNote = (headers) =>
    raw(cookieNotes, { method: "POST", body: { title: "From the browser" }, headers });
  assert.equal(
    (await raw(cookieNotes, { headers: { Cookie: cookie } })).status,
    200,
    "reads need no CSRF",
  );
  // State-changing cookie requests: allowed Origin AND the CSRF header are both required.
  assert.equal((await newNote({ Cookie: cookie })).status, 403, "no origin, no csrf");
  assert.equal((await newNote({ Cookie: cookie, Origin: webOrigin })).status, 403, "no csrf");
  assert.equal(
    (await newNote({ Cookie: cookie, Origin: webOrigin, "X-CSRF-Token": "wrong" })).status,
    403,
    "wrong csrf",
  );
  assert.equal(
    (await newNote({ Cookie: cookie, Origin: "https://evil.example", "X-CSRF-Token": csrf }))
      .status,
    403,
    "foreign origin",
  );
  const created = await newNote({ Cookie: cookie, Origin: webOrigin, "X-CSRF-Token": csrf });
  assert.equal(created.status, 201);
  // A cookie can never carry an API key, and bearer auth is unaffected by cookies.
  assert.equal(
    (await raw(cookieNotes, { headers: { Cookie: `ws_session=${rwKey}` } })).status,
    401,
  );
  assert.equal((await raw(cookieNotes, { token: session })).status, 200);
  // CORS preflight allows credentials and the CSRF header for the web origin only.
  const preflight = await fetch(`${base}/api/v1${cookieNotes}`, {
    method: "OPTIONS",
    headers: { Origin: webOrigin, "Access-Control-Request-Method": "POST" },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
  assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /X-CSRF-Token/);
  const foreign = await fetch(`${base}/api/v1${cookieNotes}`, {
    method: "OPTIONS",
    headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "POST" },
  });
  assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  assert.equal(foreign.headers.get("access-control-allow-credentials"), null);

  // Logout needs the CSRF token too, revokes the session and clears the cookie.
  assert.equal(
    (await raw("/auth/logout", { method: "POST", headers: { Cookie: cookie, Origin: webOrigin } }))
      .status,
    403,
  );
  const logout = await raw("/auth/logout", {
    method: "POST",
    headers: { Cookie: cookie, Origin: webOrigin, "X-CSRF-Token": csrf },
  });
  assert.equal(logout.status, 204);
  assert.match(logout.headers.get("set-cookie") ?? "", /^ws_session=; Max-Age=0;/);
  assert.equal((await raw("/auth/me", { headers: { Cookie: cookie } })).status, 401);

  // ---- change password: needs the current one, keeps this session, signs out the others
  const oldPassword = "correct-horse-battery-1";
  const newPassword = "a-brand-new-passphrase-42";
  const fresh = await api("/auth/login", {
    method: "POST",
    body: { email: "mcp-e2e@example.com", password: oldPassword },
  });
  const change = (body, token = fresh.token) =>
    raw("/auth/password", { token, method: "POST", body });
  const wrong = await change({ current_password: "not-my-password-1", new_password: newPassword });
  assert.equal(wrong.status, 403);
  assert.match(wrong.body.message, /current password is incorrect/);
  assert.equal(
    (await change({ current_password: oldPassword, new_password: "short" })).status,
    422,
  );
  const same = await change({ current_password: oldPassword, new_password: oldPassword });
  assert.equal(same.status, 422);
  assert.equal(same.body.error.code, "password_unchanged");
  // API keys cannot change the account password.
  assert.equal(
    (await change({ current_password: oldPassword, new_password: newPassword }, rwKey)).status,
    401,
  );
  const changed = await change({ current_password: oldPassword, new_password: newPassword });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.revoked_sessions >= 1, "the bootstrap session is signed out");
  assert.equal((await raw("/auth/me", { token: fresh.token })).status, 200, "this session stays");
  assert.equal((await raw("/auth/me", { token: session })).status, 401, "other sessions revoked");
  assert.equal(
    (await raw(ws("/notes?limit=1"), { token: rwKey })).status,
    200,
    "API keys keep working",
  );
  const loginWith = (password) =>
    raw("/auth/login", { method: "POST", body: { email: "mcp-e2e@example.com", password } });
  assert.equal((await loginWith(oldPassword)).status, 401);
  assert.equal((await loginWith(newPassword)).status, 200);

  // ---- sessions: list devices, sign one out, never touch other accounts' sessions
  const signIn = (email, password, deviceName, extra = {}) =>
    raw("/auth/login", {
      method: "POST",
      body: { email, password, device_name: deviceName, ...extra },
      headers: extra.session_transport === "cookie" ? { Origin: webOrigin } : {},
    });
  const phone = (await signIn("mcp-e2e@example.com", newPassword, "Pixel on Android")).body;
  const laptop = (await signIn("mcp-e2e@example.com", newPassword, "Firefox on Linux")).body;
  const sessionList = await raw("/auth/sessions", { token: fresh.token });
  assert.equal(sessionList.status, 200);
  const names = sessionList.body.sessions.map((entry) => entry.device_name);
  assert.ok(names.includes("Pixel on Android") && names.includes("Firefox on Linux"), names);
  const currentEntries = sessionList.body.sessions.filter((entry) => entry.current);
  assert.deepEqual(
    currentEntries.map((entry) => entry.id),
    [fresh.session.id],
    "exactly the calling session is marked current",
  );
  assert.ok(
    !/token/i.test(JSON.stringify(sessionList.body)),
    "the session list never contains a token or hash",
  );
  assert.equal((await raw("/auth/sessions", { token: rwKey })).status, 401, "API keys refused");
  assert.equal((await raw("/auth/sessions")).status, 401, "anonymous refused");

  const endPhone = await raw(`/auth/sessions/${phone.session.id}`, {
    token: fresh.token,
    method: "DELETE",
  });
  assert.equal(endPhone.status, 204);
  assert.equal((await raw("/auth/me", { token: phone.token })).status, 401, "revoked at once");
  assert.equal((await raw("/auth/me", { token: laptop.token })).status, 200, "others unaffected");
  const repeatRevoke = await raw(`/auth/sessions/${phone.session.id}`, {
    token: fresh.token,
    method: "DELETE",
  });
  assert.equal(repeatRevoke.status, 404, "already revoked");
  assert.equal(
    (await raw("/auth/sessions/not-a-uuid", { token: fresh.token, method: "DELETE" })).status,
    400,
  );

  // Another account's sessions are invisible and cannot be revoked.
  await api("/admin/accounts", {
    token: fresh.token,
    method: "POST",
    body: {
      email: "second@example.com",
      password: "second-account-pass-1",
      display_name: "Second",
    },
  });
  const secondAccount = (
    await signIn("second@example.com", "second-account-pass-1", "Other laptop")
  ).body;
  const foreignRevoke = await raw(`/auth/sessions/${secondAccount.session.id}`, {
    token: fresh.token,
    method: "DELETE",
  });
  assert.equal(foreignRevoke.status, 404, "a foreign session looks like it does not exist");
  assert.equal((await raw("/auth/me", { token: secondAccount.token })).status, 200);
  assert.ok(
    (await raw("/auth/sessions", { token: secondAccount.token })).body.sessions.every(
      (entry) => entry.device_name === "Other laptop",
    ),
  );

  // A cookie session needs CSRF to revoke; revoking itself also clears the cookie.
  const browser = await signIn("mcp-e2e@example.com", newPassword, "Chrome on Linux", {
    session_transport: "cookie",
  });
  const browserCookie = (browser.headers.get("set-cookie") ?? "").split(";")[0];
  const revokeOwn = (extra) =>
    raw(`/auth/sessions/${browser.body.session.id}`, {
      method: "DELETE",
      headers: { Cookie: browserCookie, Origin: webOrigin, ...extra },
    });
  assert.equal((await revokeOwn({})).status, 403, "no CSRF header");
  const ended = await revokeOwn({ "X-CSRF-Token": browser.body.csrf_token });
  assert.equal(ended.status, 204);
  assert.match(ended.headers.get("set-cookie") ?? "", /^ws_session=; Max-Age=0;/);
  assert.equal((await raw("/auth/me", { headers: { Cookie: browserCookie } })).status, 401);

  // ---- rate limiting: repeated failed logins for one account are throttled
  const attempt = () =>
    raw("/auth/login", {
      method: "POST",
      body: { email: "ghost@example.com", password: "wrong-password-123" },
    });
  for (let i = 0; i < 10; i += 1) assert.equal((await attempt()).status, 401);
  const throttled = await attempt();
  assert.equal(throttled.status, 429);
  assert.equal(throttled.body.kind, "rate_limited");
  assert.ok(Number(throttled.headers.get("retry-after")) >= 1);
  assert.ok(throttled.body.retry_after_secs >= 1);
  // Other accounts are unaffected by that lockout.
  const ok = await raw("/auth/login", {
    method: "POST",
    body: { email: "mcp-e2e@example.com", password: newPassword },
  });
  assert.equal(ok.status, 200);

  console.log(
    "mcp e2e passed: 16 tools, read/write, read-only key, read-only mode, bad key, list/revision API, cookie session + CSRF, change password, sessions, login rate limit",
  );
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  cleanup();
}
