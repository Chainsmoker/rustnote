// Creates the first (superuser) account on a deployment that protects bootstrap with the
// BOOTSTRAP_TOKEN secret. The token is read from a local file (default:
// ~/.config/workspace-notes/bootstrap-token) or WORKSPACE_BOOTSTRAP_TOKEN; the email, display
// name and password are asked on the terminal (password hidden) or read from WORKSPACE_EMAIL /
// WORKSPACE_DISPLAY_NAME / WORKSPACE_PASSWORD. Nothing is printed except the outcome.
// Usage: node scripts/bootstrap-remote.mjs [https://notes.alejandr0.dev]
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";

const base = (process.argv[2] ?? "https://notes.alejandr0.dev").replace(/\/+$/, "");
const tokenFile = join(homedir(), ".config/workspace-notes/bootstrap-token");
const token =
  process.env.WORKSPACE_BOOTSTRAP_TOKEN ??
  (() => {
    try {
      return readFileSync(tokenFile, "utf8").trim();
    } catch {
      return "";
    }
  })();

async function ask(question, { hidden = false } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    rl._writeToOutput = (text) => {
      if (text.startsWith(question)) rl.output.write(question);
    };
  }
  const answer = await rl.question(question);
  rl.close();
  if (hidden) process.stdout.write("\n");
  return answer.trim();
}

const email = process.env.WORKSPACE_EMAIL ?? (await ask("Email: "));
const displayName = process.env.WORKSPACE_DISPLAY_NAME ?? (await ask("Display name: "));
const password =
  process.env.WORKSPACE_PASSWORD ?? (await ask("Password (12+ chars): ", { hidden: true }));

const headers = { "Content-Type": "application/json" };
if (token) headers["X-Bootstrap-Token"] = token;
const res = await fetch(`${base}/api/v1/auth/bootstrap`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    email,
    password,
    display_name: displayName,
    device_name: "Bootstrap script",
  }),
});
if (res.status === 201) {
  console.log(`Account created. Sign in at ${base}/login`);
} else {
  const body = await res.text();
  console.error(`Bootstrap failed (${res.status}): ${body}`);
  process.exit(1);
}
