import { z } from "zod";
import {
  addCounts,
  emptyCounts,
  roundCounts,
  type ScoredShot,
  STRENGTHS,
  shares,
  shooterLines,
  teamCounts,
} from "../metrics/shotMetrics.ts";
import { scoreShots } from "../metrics/xg.ts";
import type { NhlClient } from "../nhl/client.ts";
import { extractShots } from "../nhl/shots.ts";
import { FINAL_STATES } from "../nhl/types.ts";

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

const strength = z
  .enum(STRENGTHS)
  .default("5v5")
  .describe(
    "Game state from the team's side: 5v5 (no empty net), even (any equal skaters), pp (power play), pk (penalty kill), or all.",
  );

const MAX_SHOOTERS = 10;

/** Counts and shares for both teams in one game, plus the top shooters. */
function gameMetrics(shots: ScoredShot[], away: string, home: string, filter: (typeof STRENGTHS)[number]) {
  const team = (abbrev: string) => {
    const counts = teamCounts(shots, abbrev, filter);
    return { team: abbrev, ...roundCounts(counts), ...shares(counts) };
  };
  return {
    teams: [team(away), team(home)],
    shooters: shooterLines(shots, filter).slice(0, MAX_SHOOTERS),
  };
}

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
        "Get every shot attempt in one game: result, shot type, shooter, strength (such as 5v5), coordinates, and expected goals (xg). Coordinates are normalized so the shooting team attacks toward +x, with the net at x = 89. xg is null for blocked shots and shots without coordinates.",
      inputSchema: { gameId: z.number().int().describe("Game ID from get_games.") },
      handler: async ({ gameId }) => {
        const game = await client.playByPlay(gameId);
        return {
          gameId: game.id,
          date: game.gameDate,
          state: game.gameState,
          away: game.awayTeam.abbrev,
          home: game.homeTeam.abbrev,
          shots: scoreShots(extractShots(game)),
        };
      },
    }),
    defineTool({
      name: "get_game_metrics",
      description:
        "Get shot metrics for both teams in one game at a game state: shot attempts (cf/ca, Corsi), unblocked attempts (ff/fa, Fenwick), shots on goal (sf/sa), goals (gf/ga), expected goals (xgf/xga), and each team's share as a percentage. Also lists the top 10 shooters by individual expected goals (ixg).",
      inputSchema: {
        gameId: z.number().int().describe("Game ID from get_games."),
        strength,
      },
      handler: async ({ gameId, strength }) => {
        const game = await client.playByPlay(gameId);
        const shots = scoreShots(extractShots(game));
        return {
          gameId: game.id,
          date: game.gameDate,
          state: game.gameState,
          strength,
          ...gameMetrics(shots, game.awayTeam.abbrev, game.homeTeam.abbrev, strength),
        };
      },
    }),
    defineTool({
      name: "get_team_metrics",
      description:
        "Get one team's shot metrics summed over its finished regular-season games in a season, at a game state: shot attempts (Corsi), unblocked attempts (Fenwick), shots on goal, goals, expected goals for and against, and shares. Also lists the team's top 10 shooters by individual expected goals. The first call for a season fetches each game, which can take 30 seconds.",
      inputSchema: {
        team: z
          .string()
          .regex(/^[A-Z]{3}$/, "Use a 3-letter team abbreviation, such as TOR.")
          .describe("Team abbreviation, such as TOR."),
        season: z
          .string()
          .regex(/^\d{8}$/, "Use 8 digits, such as 20252026.")
          .describe("Season, such as 20252026."),
        strength,
      },
      handler: async ({ team, season, strength }) => {
        const schedule = await client.clubSchedule(team, season);
        const games = schedule.games.filter((g) => g.gameType === 2 && FINAL_STATES.has(g.gameState));
        let counts = emptyCounts();
        const allShots: ScoredShot[] = [];
        for (const g of games) {
          const shots = scoreShots(extractShots(await client.playByPlay(g.id)));
          counts = addCounts(counts, teamCounts(shots, team, strength));
          allShots.push(...shots);
        }
        return {
          team,
          season,
          strength,
          games: games.length,
          firstGame: games[0]?.gameDate ?? null,
          lastGame: games.at(-1)?.gameDate ?? null,
          ...roundCounts(counts),
          ...shares(counts),
          shooters: shooterLines(allShots, strength, team).slice(0, MAX_SHOOTERS),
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
