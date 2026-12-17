import { Badge, Button } from "@workspace-app/ui";
import { Check, Copy, LogIn } from "lucide-react";
import { useId, useState } from "react";
import { Link } from "react-router";
import { DEFAULT_API_BASE_URL, useAuth } from "../../app/auth/AuthProvider";

/** Placeholder shown instead of a secret: keys are only revealed once, in API keys. */
export const API_KEY_PLACEHOLDER = "<paste a key from Settings → API keys>";

const readTools = [
  "list_projects",
  "get_project",
  "get_task",
  "list_folders",
  "list_notes",
  "search_notes",
  "get_note",
  "list_files",
  "get_file",
];
const writeTools = [
  "create_note",
  "update_note",
  "create_folder",
  "create_task",
  "update_task",
  "add_subtask",
  "update_subtask",
];

/** Builds the `mcpServers` entry understood by common MCP clients. */
export function buildMcpClientConfig(options: {
  apiUrl: string;
  workspaceId: string;
  readOnly: boolean;
}): string {
  const env: Record<string, string> = {
    WORKSPACE_API_URL: options.apiUrl.replace(/\/+$/, ""),
    WORKSPACE_ID: options.workspaceId,
    WORKSPACE_API_KEY: API_KEY_PLACEHOLDER,
  };
  if (options.readOnly) env.WORKSPACE_MCP_READ_ONLY = "1";
  return JSON.stringify({ mcpServers: { workspace: { command: "workspace-mcp", env } } }, null, 2);
}

export function McpSetupSection() {
  const { status, workspace } = useAuth();
  const [readOnly, setReadOnly] = useState(true);
  const [copied, setCopied] = useState(false);
  const readOnlyId = useId();
  const configId = useId();
  const workspaceId = status === "authenticated" ? (workspace?.id ?? null) : null;

  if (!workspaceId) {
    return (
      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <h3>MCP server</h3>
            <p>Sign in to get the connection settings for this workspace.</p>
          </div>
          <Link
            to="/login?from=%2Fsettings%3Fsection%3Dmcp"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-on-primary hover:bg-primary-hover"
          >
            <LogIn size={15} aria-hidden /> Sign in
          </Link>
        </header>
      </div>
    );
  }

  const config = buildMcpClientConfig({ apiUrl: DEFAULT_API_BASE_URL, workspaceId, readOnly });

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(config);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be unavailable in non-secure contexts; the text stays selectable.
    }
  }

  return (
    <div className="settings-stack">
      <div className="settings-card">
        <header className="settings-card-header">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3>Local MCP server</h3>
              <Badge>stdio</Badge>
            </div>
            <p>
              <code>workspace-mcp</code> runs on your computer and lets MCP clients such as coding
              agents read and update this workspace through the API, authenticated with a workspace
              API key. It never deletes or trashes anything.
            </p>
          </div>
        </header>

        <ol className="settings-steps">
          <li>
            Build it from the repository: <code>cargo install --path crates/mcp --locked</code>
          </li>
          <li>
            Create a key in <Link to="/settings?section=api">API keys</Link>. Choose{" "}
            <strong>Read only</strong> unless the agent should change data.
          </li>
          <li>Add this entry to your MCP client configuration and paste the key.</li>
        </ol>

        <label className="settings-checkbox" htmlFor={readOnlyId}>
          <input
            id={readOnlyId}
            type="checkbox"
            checked={readOnly}
            onChange={(event) => setReadOnly(event.currentTarget.checked)}
          />
          Read-only tools (hide create and update tools)
        </label>

        <div className="settings-code">
          <div className="settings-card-header">
            <label htmlFor={configId}>MCP client configuration</label>
            <Button size="sm" variant="secondary" onClick={() => void handleCopy()}>
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <textarea
            id={configId}
            readOnly
            spellCheck={false}
            rows={config.split("\n").length}
            value={config}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      </div>

      <div className="settings-card">
        <h3>Available tools</h3>
        <ul className="settings-integrations" aria-label="MCP tools">
          {[...readTools, ...writeTools].map((tool) => {
            const writes = writeTools.includes(tool);
            return (
              <li key={tool}>
                <div className="min-w-0">
                  <code>{tool}</code>
                </div>
                <Badge tone={writes && !readOnly ? "accent" : "neutral"}>
                  {writes ? (readOnly ? "Hidden" : "Writes data") : "Read"}
                </Badge>
              </li>
            );
          })}
        </ul>
        <p>
          Write tools also need a key with the Read and write scope; the API rejects writes made
          with a Read only key. Agents receive note and task text as untrusted data.
        </p>
      </div>
    </div>
  );
}
