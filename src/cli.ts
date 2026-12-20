import { query } from "@anthropic-ai/claude-agent-sdk";
import { HttpCache } from "./db/cache.ts";
import { NhlClient } from "./nhl/client.ts";
import { createNhlServer, NHL_TOOL_NAMES } from "./tools.ts";

const SYSTEM_PROMPT = `You are a hockey analyst. Answer questions about the NHL with data from your tools.

- Get every number from a tool call. Never estimate or recall stats from memory.
- If the tools can't answer the question, say what's missing.
- End with a short "Method" section that lists the games, dates, and calculations you used.

Today's date is ${new Date().toISOString().slice(0, 10)}.`;

async function main() {
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) {
    console.error('Usage: pnpm ask "How did the Oilers do last night?"');
    process.exit(1);
  }

  const cache = new HttpCache(process.env.HOCKEY_AGENT_DB ?? "data/cache.db");
  const nhl = createNhlServer(new NhlClient({ cache }));

  try {
    for await (const message of query({
      prompt: question,
      options: {
        systemPrompt: SYSTEM_PROMPT,
        model: process.env.HOCKEY_AGENT_MODEL ?? "claude-sonnet-5-5",
        mcpServers: { nhl },
        tools: [],
        allowedTools: NHL_TOOL_NAMES,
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
