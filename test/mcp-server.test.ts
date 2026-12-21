import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { HttpCache } from "../src/db/cache.ts";
import { createNhlMcpServer } from "../src/mcp/server.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { game, shiftChart } from "./fixtures.ts";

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
      "find_player",
      "get_game_metrics",
      "get_game_player_metrics",
      "get_game_shots",
      "get_games",
      "get_goalie_metrics",
      "get_line_combinations",
      "get_player_metrics",
      "get_standings",
      "get_team_metrics",
    ]);
  });

  async function callRaw(name: string, args: Record<string, unknown>, shifts = shiftChart) {
    const client = await connect(async (url) => {
      if (url.includes("/club-schedule-season/OTT/20262027")) {
        return new Response(JSON.stringify(schedule));
      }
      if (url.includes("/gamecenter/1/play-by-play")) return new Response(JSON.stringify(game));
      if (url.includes("/shiftcharts?cayenneExp=gameId=1")) return new Response(JSON.stringify(shifts));
      if (url.includes("/player/200/game-log/20262027/2")) return new Response(JSON.stringify(gameLog));
      if (url.includes("/player/301/game-log/20262027/2")) return new Response(JSON.stringify(goalieLog));
      if (url.includes("/search/player?") && url.includes("q=Scorer")) {
        return new Response(JSON.stringify(search));
      }
      return new Response("", { status: 404 });
    });
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as Array<{ type: string; text: string }>;
    return { isError: result.isError === true, text: content!.text };
  }

  async function call(name: string, args: Record<string, unknown>) {
    return JSON.parse((await callRaw(name, args)).text);
  }

  const gameLog = {
    gameLog: [
      { gameId: 1, teamAbbrev: "OTT", gameDate: "2026-12-18", goals: 1, assists: 0, points: 1, plusMinus: 0, powerPlayGoals: 1, shots: 1, pim: 2, toi: "03:00" },
    ],
  };

  const goalieLog = {
    gameLog: [
      { gameId: 1, teamAbbrev: "CHI", gameDate: "2026-12-18", gamesStarted: 1, decision: "L", shotsAgainst: 1, goalsAgainst: 1, shutouts: 0, toi: "40:00" },
    ],
  };

  const search = [
    { playerId: "200", name: "Home Scorer", positionCode: "L", teamAbbrev: "OTT", lastTeamAbbrev: "OTT", lastSeasonId: "20262027", sweaterNumber: 9, active: true },
  ];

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

  it("finds players by name", async () => {
    expect(await call("find_player", { name: "Scorer" })).toEqual([
      { playerId: 200, name: "Home Scorer", position: "L", team: "OTT", active: true, lastSeason: "20262027" },
    ]);
  });

  it("returns every skater's on-ice and individual metrics in one game", async () => {
    const result = await call("get_game_player_metrics", { gameId: 1, strength: "all" });
    expect(result.players.map((p: { playerId: number }) => p.playerId)).toEqual([100, 101, 200]);
    expect(result.players[2]).toMatchObject({
      name: "Home Scorer",
      toiMinutes: 3,
      onIce: { cf: 1, ca: 1, gf: 1, cfPct: 50, gfPct: 100 },
      individual: { goals: 1 },
      per60: { cf: 20, ca: 20 },
    });
  });

  it("returns each goalie's metrics in the same game", async () => {
    const result = await call("get_game_player_metrics", { gameId: 1, strength: "all" });
    expect(result.goalies.map((g: { playerId: number }) => g.playerId)).toEqual([301, 300]);
    expect(result.goalies[0]).toMatchObject({
      name: "Away Goalie",
      team: "CHI",
      toiMinutes: 40,
      shotsAgainst: 1,
      goalsAgainst: 1,
      svPct: 0,
    });
    expect(result.goalies[0].gsax).toBeLessThan(0);
    expect(result.goalies[1]).toMatchObject({ team: "OTT", shotsAgainst: 1, goalsAgainst: 0, svPct: 1 });
  });

  it("returns a goalie's season with box-score totals and GSAx", async () => {
    const result = await call("get_goalie_metrics", { playerId: 301, season: "20262027", strength: "all" });
    expect(result).toMatchObject({
      playerId: 301,
      name: "Away Goalie",
      boxScore: { games: 1, gamesStarted: 1, losses: 1, shotsAgainst: 1, goalsAgainst: 1, svPct: 0, toiMinutes: 40 },
      gamesMeasured: 1,
      gamesMissingShifts: [],
      toiMinutes: 40,
      shotsAgainst: 1,
      goalsAgainst: 1,
    });
    expect(result.gsax).toBeCloseTo(result.xga - 1, 2);
    expect(result.danger).toHaveProperty("high");
  });

  it("reports a game without shift charts as an error", async () => {
    const result = await callRaw("get_game_player_metrics", { gameId: 1 }, { data: [] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("no shift charts");
  });

  it("returns a team's lines for one game and for a season", async () => {
    const game = await call("get_line_combinations", { team: "OTT", gameId: 1, strength: "all" });
    expect(game).toMatchObject({ team: "OTT", gameId: 1, gamesMeasured: 1, teamToiMinutes: 3 });
    // The fixture never has three Ottawa forwards on the ice, so there are no lines.
    expect(game.forwardLines).toEqual([]);
    expect(game.coveragePct).toEqual({ forwards: 0, defense: 0 });

    const season = await call("get_line_combinations", { team: "OTT", season: "20262027", strength: "all" });
    expect(season).toMatchObject({ season: "20262027", gamesMeasured: 1, gamesMissingShifts: [] });
  });

  it("asks for either a game or a season for lines", async () => {
    const both = await callRaw("get_line_combinations", { team: "OTT", gameId: 1, season: "20262027" });
    const neither = await callRaw("get_line_combinations", { team: "OTT" });
    expect([both.isError, neither.isError]).toEqual([true, true]);
    expect(both.text).toContain("either gameId or season");
  });

  it("rejects lines for a team that wasn't in the game", async () => {
    const result = await callRaw("get_line_combinations", { team: "TOR", gameId: 1 });
    expect(result).toMatchObject({ isError: true, text: "TOR didn't play in game 1." });
  });

  it("returns a player's season with box-score totals and on-ice metrics", async () => {
    const result = await call("get_player_metrics", { playerId: 200, season: "20262027", strength: "all" });
    expect(result).toMatchObject({
      playerId: 200,
      name: "Home Scorer",
      boxScore: { games: 1, goals: 1, points: 1, toiMinutes: 3 },
      gamesMeasured: 1,
      gamesMissingShifts: [],
      toiMinutes: 3,
      onIce: { cf: 1, ca: 1, gf: 1 },
    });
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
