import { query } from "@anthropic-ai/claude-agent-sdk";
import { analystInstructions, defaultDbPath } from "./config.ts";
import { HttpCache } from "./db/cache.ts";
import { NhlClient } from "./nhl/client.ts";
import { createNhlSdkServer, SDK_SERVER_NAME } from "./tools/sdk.ts";

const SYSTEM_PROMPT = `${analystInstructions()}

Today's date is ${new Date().toISOString().slice(0, 10)}.`;

async function main() {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) {
    console.error('Usage: pnpm ask "How did the Oilers do last night?"');
    process.exit(1);
  }

  const cache = new HttpCache(defaultDbPath());
  const nhl = createNhlSdkServer(new NhlClient({ cache }));

  try {
    for await (const message of query({
      prompt: question,
      options: {
        systemPrompt: SYSTEM_PROMPT,
        model: process.env.HOCKEY_AGENT_MODEL ?? "claude-sonnet-5-5",
        mcpServers: { [SDK_SERVER_NAME]: nhl.server },
        tools: [],
        allowedTools: nhl.toolNames,
        settingSources: [],
        maxTurns: 20,
        maxBudgetUsd: Number(process.env.HOCKEY_AGENT_MAX_USD ?? "0.50"),
      },
    })) {
      if (message.type !== "result") continue;
      if (message.subtype === "success") {
        console.log(message.result);
      } else {
        console.error(`Stopped: ${message.subtype}`);
        process.exitCode = 1;
      }
      console.error(`\nCost: $${message.total_cost_usd.toFixed(4)}`);
    }
  } finally {
    cache.close();
  }
}

await main();
