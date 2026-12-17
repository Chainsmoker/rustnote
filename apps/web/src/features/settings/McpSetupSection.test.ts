import { describe, expect, it } from "vitest";
import { API_KEY_PLACEHOLDER, buildMcpClientConfig } from "./McpSetupSection";

describe("buildMcpClientConfig", () => {
  const workspaceId = "0193b6a2-0000-7000-8000-000000000001";

  it("produces a read-only stdio entry with a key placeholder", () => {
    const parsed = JSON.parse(
      buildMcpClientConfig({ apiUrl: "https://api.example.com/", workspaceId, readOnly: true }),
    ) as { mcpServers: { workspace: { command: string; env: Record<string, string> } } };
    expect(parsed.mcpServers.workspace).toEqual({
      command: "workspace-mcp",
      env: {
        WORKSPACE_API_URL: "https://api.example.com",
        WORKSPACE_ID: workspaceId,
        WORKSPACE_API_KEY: API_KEY_PLACEHOLDER,
        WORKSPACE_MCP_READ_ONLY: "1",
      },
    });
  });

  it("omits the read-only flag when write tools are enabled", () => {
    const config = buildMcpClientConfig({
      apiUrl: "http://127.0.0.1:8787",
      workspaceId,
      readOnly: false,
    });
    expect(config).not.toContain("WORKSPACE_MCP_READ_ONLY");
  });
});
