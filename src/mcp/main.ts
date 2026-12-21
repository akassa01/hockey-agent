import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { defaultDbPath } from "../config.ts";
import { HttpCache } from "../db/cache.ts";
import { NhlClient } from "../nhl/client.ts";
import { createNhlMcpServer } from "./server.ts";

const cache = new HttpCache(defaultDbPath());
const server = createNhlMcpServer(new NhlClient({ cache }));

const shutdown = async () => {
  await server.close();
  cache.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await server.connect(new StdioServerTransport());
