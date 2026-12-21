import { z } from "zod";
import type { NhlClient } from "../nhl/client.ts";
import { extractShots } from "../nhl/shots.ts";

/** A tool described once and served by both the Agent SDK CLI and the MCP server. */
export interface ToolSpec<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  description: string;
  inputSchema: Shape;
  handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>;
}

/** A tool with its argument types erased, so tools with different inputs share one list. */
export type AnyToolSpec = ToolSpec<z.ZodRawShape> & {
  handler: (args: Record<string, unknown>) => Promise<unknown>;
};

/** Checks the handler against its own schema, then erases the types for the shared list. */
function defineTool<Shape extends z.ZodRawShape>(spec: ToolSpec<Shape>): AnyToolSpec {
  return spec as unknown as AnyToolSpec;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

export function nhlTools(client: NhlClient): AnyToolSpec[] {
  return [
    defineTool({
      name: "get_games",
      description:
        "List NHL games on a date with game IDs, teams, scores, and game state. OFF or FINAL means the game is over.",
      inputSchema: { date: isoDate.describe("Game date, YYYY-MM-DD.") },
      handler: async ({ date }) => {
        const board = await client.scoreboard(date);
        return board.games.map((g) => ({
          gameId: g.id,
          away: g.awayTeam.abbrev,
          home: g.homeTeam.abbrev,
          awayScore: g.awayTeam.score ?? null,
          homeScore: g.homeTeam.score ?? null,
          state: g.gameState,
          startTimeUTC: g.startTimeUTC,
        }));
      },
    }),
    defineTool({
      name: "get_game_shots",
      description:
        "Get every shot attempt in one game: result, shot type, shooter, strength (such as 5v5), and coordinates. Coordinates are normalized so the shooting team attacks toward +x, with the net at x = 89.",
      inputSchema: { gameId: z.number().int().describe("Game ID from get_games.") },
      handler: async ({ gameId }) => {
        const game = await client.playByPlay(gameId);
        return {
          gameId: game.id,
          date: game.gameDate,
          state: game.gameState,
          away: game.awayTeam.abbrev,
          home: game.homeTeam.abbrev,
          shots: extractShots(game),
        };
      },
    }),
    defineTool({
      name: "get_standings",
      description:
        "Get league standings: games played, wins, losses, overtime losses, points, goals for, and goals against.",
      inputSchema: {
        date: isoDate.optional().describe("Standings as of this date. Omit for today."),
      },
      handler: async ({ date }) => {
        const { standings } = await client.standings(date);
        return standings.map((s) => ({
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
        }));
      },
    }),
  ];
}

/** Runs a tool and wraps its result, or its error, as MCP text content. */
export async function runTool(spec: AnyToolSpec, args: Record<string, unknown>) {
  try {
    const value = await spec.handler(args);
    return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text" as const, text: message }], isError: true };
  }
}
