import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { NhlClient } from "../nhl/client.ts";
import { nhlTools, runTool } from "./definitions.ts";

export const SDK_SERVER_NAME = "hockey";

/** Serves the NHL tools in-process for the Agent SDK CLI. */
export function createNhlSdkServer(client: NhlClient) {
  const specs = nhlTools(client);
  return {
    server: createSdkMcpServer({
      name: SDK_SERVER_NAME,
      version: "0.3.0",
      alwaysLoad: true,
      tools: specs.map((spec) =>
        tool(spec.name, spec.description, spec.inputSchema, (args) => runTool(spec, args), {
          annotations: { readOnlyHint: true },
        }),
      ),
    }),
    toolNames: specs.map((spec) => `mcp__${SDK_SERVER_NAME}__${spec.name}`),
  };
}
