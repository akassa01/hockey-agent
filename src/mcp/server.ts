import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { NhlClient } from "../nhl/client.ts";
import { nhlTools, runTool } from "../tools/definitions.ts";

/** Builds the standalone MCP server that Claude Code, Claude Desktop, and other clients run. */
export function createNhlMcpServer(client: NhlClient): McpServer {
  const server = new McpServer({ name: "hockey-agent", version: "0.2.0" });
  for (const spec of nhlTools(client)) {
    server.registerTool(
      spec.name,
      {
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: { readOnlyHint: true, openWorldHint: true },
      },
      (args: Record<string, unknown>) => runTool(spec, args),
    );
  }
  return server;
}
