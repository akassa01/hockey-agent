import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { NhlClient } from "./nhl/client.ts";
import { extractShots } from "./nhl/shots.ts";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

function json(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

/** The NHL data tools the agent can call, served in-process over MCP. */
export function createNhlServer(client: NhlClient) {
  return createSdkMcpServer({
    name: "nhl",
    version: "0.1.0",
    alwaysLoad: true,
    tools: [
      tool(
        "get_games",
        "List NHL games on a date with game IDs, teams, scores, and game state. OFF or FINAL means the game is over.",
        { date: isoDate.describe("Game date, YYYY-MM-DD.") },
        async ({ date }) => {
          const board = await client.scoreboard(date);
          return json(
            board.games.map((g) => ({
              gameId: g.id,
              away: g.awayTeam.abbrev,
              home: g.homeTeam.abbrev,
              awayScore: g.awayTeam.score ?? null,
              homeScore: g.homeTeam.score ?? null,
              state: g.gameState,
              startTimeUTC: g.startTimeUTC,
            })),
          );
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "get_game_shots",
        "Get every shot attempt in one game: result, shot type, shooter, strength (such as 5v5), and coordinates. Coordinates are normalized so the shooting team attacks toward +x, with the net at x = 89.",
        { gameId: z.number().int().describe("Game ID from get_games.") },
        async ({ gameId }) => {
          const game = await client.playByPlay(gameId);
          return json({
            gameId: game.id,
            date: game.gameDate,
            state: game.gameState,
            away: game.awayTeam.abbrev,
            home: game.homeTeam.abbrev,
            shots: extractShots(game),
          });
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "get_standings",
        "Get league standings: games played, wins, losses, overtime losses, points, goals for, and goals against.",
        { date: isoDate.optional().describe("Standings as of this date. Omit for today.") },
        async ({ date }) => {
          const { standings } = await client.standings(date);
          return json(
            standings.map((s) => ({
              team: s.teamAbbrev.default,
              name: s.teamName.default,
              conference: s.conferenceName,
              division: s.divisionName,
              gp: s.gamesPlayed,
              w: s.wins,
              l: s.losses,
              otl: s.otLosses,
              pts: s.points,
              gf: s.goalFor,
              ga: s.goalAgainst,
            })),
          );
        },
        { annotations: { readOnlyHint: true } },
      ),
    ],
  });
}

export const NHL_TOOL_NAMES = [
  "mcp__nhl__get_games",
  "mcp__nhl__get_game_shots",
  "mcp__nhl__get_standings",
];
