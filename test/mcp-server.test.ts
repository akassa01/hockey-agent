import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { HttpCache } from "../src/db/cache.ts";
import { createNhlMcpServer } from "../src/mcp/server.ts";
import { NhlClient } from "../src/nhl/client.ts";

const standings = {
  standings: [
    {
      teamAbbrev: { default: "CAR" },
      teamName: { default: "Carolina Hurricanes" },
      conferenceName: "Eastern",
      divisionName: "Metropolitan",
      gamesPlayed: 35,
      wins: 27,
      losses: 5,
      otLosses: 3,
      points: 57,
      goalFor: 142,
      goalAgainst: 73,
    },
  ],
};

let cache: HttpCache;
afterEach(() => cache.close());

async function connect(fetch: (url: string) => Promise<Response>) {
  cache = new HttpCache(":memory:");
  const server = createNhlMcpServer(new NhlClient({ cache, fetch, maxRetries: 0 }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

describe("MCP server", () => {
  it("lists the three NHL tools", async () => {
    const client = await connect(async () => new Response("{}"));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["get_game_shots", "get_games", "get_standings"]);
  });

  it("returns compact standings rows", async () => {
    const client = await connect(async () => new Response(JSON.stringify(standings)));
    const result = await client.callTool({ name: "get_standings", arguments: { date: "2026-12-18" } });
    const [content] = result.content as Array<{ type: string; text: string }>;
    expect(JSON.parse(content!.text)).toEqual([
      expect.objectContaining({ team: "CAR", pts: 57, gf: 142, ga: 73 }),
    ]);
  });

  it("reports API failures as tool errors instead of crashing", async () => {
    const client = await connect(async () => new Response("", { status: 503 }));
    const result = await client.callTool({ name: "get_standings", arguments: {} });
    expect(result.isError).toBe(true);
  });

  it("rejects a malformed date", async () => {
    const client = await connect(async () => new Response("{}"));
    const result = await client.callTool({ name: "get_games", arguments: { date: "Dec 18" } });
    expect(result.isError).toBe(true);
  });
});
