import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { HttpCache } from "../src/db/cache.ts";
import { createNhlMcpServer } from "../src/mcp/server.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { game } from "./fixtures.ts";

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
  it("lists the NHL tools", async () => {
    const client = await connect(async () => new Response("{}"));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "get_game_metrics",
      "get_game_shots",
      "get_games",
      "get_standings",
      "get_team_metrics",
    ]);
  });

  async function call(name: string, args: Record<string, unknown>) {
    const client = await connect(async (url) => {
      if (url.includes("/club-schedule-season/OTT/20262027")) {
        return new Response(JSON.stringify(schedule));
      }
      if (url.includes("/gamecenter/1/play-by-play")) return new Response(JSON.stringify(game));
      return new Response("", { status: 404 });
    });
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as Array<{ type: string; text: string }>;
    return JSON.parse(content!.text);
  }

  const schedule = {
    games: [
      { id: 1, gameDate: "2026-12-18", gameType: 2, gameState: "OFF", awayTeam: { id: 16, abbrev: "CHI" }, homeTeam: { id: 9, abbrev: "OTT" } },
      // Preseason and unfinished games are left out.
      { id: 2, gameDate: "2026-09-20", gameType: 1, gameState: "OFF", awayTeam: { id: 16, abbrev: "CHI" }, homeTeam: { id: 9, abbrev: "OTT" } },
      { id: 3, gameDate: "2027-01-05", gameType: 2, gameState: "FUT", awayTeam: { id: 16, abbrev: "CHI" }, homeTeam: { id: 9, abbrev: "OTT" } },
    ],
  };

  it("adds xg to every unblocked shot", async () => {
    const { shots } = await call("get_game_shots", { gameId: 1 });
    expect(shots).toHaveLength(2);
    for (const s of shots) expect(s.xg).toBeGreaterThan(0);
  });

  it("returns game metrics for both teams at the requested strength", async () => {
    const all = await call("get_game_metrics", { gameId: 1, strength: "all" });
    expect(all.teams.map((t: { team: string }) => t.team)).toEqual(["CHI", "OTT"]);
    expect(all.teams[1]).toMatchObject({ team: "OTT", cf: 1, ca: 1, gf: 1, ga: 0, gfPct: 100 });
    expect(all.teams[1].xgf).toBeGreaterThan(0);
    expect(all.shooters.map((s: { playerId: number }) => s.playerId).sort()).toEqual([100, 200]);

    // The default is 5v5, which drops the home power-play goal.
    const fiveOnFive = await call("get_game_metrics", { gameId: 1 });
    expect(fiveOnFive.strength).toBe("5v5");
    expect(fiveOnFive.teams[1]).toMatchObject({ cf: 0, ca: 1, gf: 0 });
  });

  it("sums team metrics over finished regular-season games only", async () => {
    const result = await call("get_team_metrics", { team: "OTT", season: "20262027", strength: "all" });
    expect(result).toMatchObject({ team: "OTT", games: 1, firstGame: "2026-12-18", cf: 1, ca: 1, gf: 1 });
    expect(result.shooters.map((s: { team: string }) => s.team)).toEqual(["OTT"]);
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
