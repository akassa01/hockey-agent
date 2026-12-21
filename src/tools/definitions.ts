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
import {
  addPlayerTotals,
  type PlayerTotals,
  per60,
  playerGameTotals,
} from "../metrics/playerMetrics.ts";
import {
  addGoalieTotals,
  DANGER_THRESHOLDS,
  type GoalieTotals,
  goalieGameTotals,
  goalieRow,
  savePct,
} from "../metrics/goalieMetrics.ts";
import {
  addTeamLines,
  emptyTeamLines,
  type LineTotals,
  type TeamLines,
  teamGameLines,
  type Unit,
} from "../metrics/lineMetrics.ts";
import { scoreShots } from "../metrics/xg.ts";
import type { NhlClient } from "../nhl/client.ts";
import { parseShifts } from "../nhl/shifts.ts";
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

const season = z
  .string()
  .regex(/^\d{8}$/, "Use 8 digits, such as 20252026.")
  .describe("Season, such as 20252026.");

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function clockSeconds(clock: string): number {
  const [min = 0, sec = 0] = clock.split(":").map(Number);
  return min * 60 + sec;
}

/** One skater's totals, shaped for the model: shares, rates per 60, and rounded xG. */
function playerRow(t: PlayerTotals) {
  const toi = t.toiSeconds;
  return {
    playerId: t.playerId,
    name: t.name,
    team: t.team,
    position: t.position,
    toiMinutes: round(toi / 60, 1),
    onIce: { ...roundCounts(t.onIce), ...shares(t.onIce) },
    individual: { ...t.individual, ixg: round(t.individual.ixg, 2) },
    per60: {
      cf: per60(t.onIce.cf, toi),
      ca: per60(t.onIce.ca, toi),
      xgf: per60(t.onIce.xgf, toi),
      xga: per60(t.onIce.xga, toi),
      icf: per60(t.individual.icf, toi),
      ixg: per60(t.individual.ixg, toi),
      goals: per60(t.individual.goals, toi),
    },
  };
}

/**
 * Per-skater and per-goalie totals for one finished or live game. Both are null when the NHL
 * has no shifts for it.
 */
async function gamePlayerTotals(
  client: NhlClient,
  gameId: number,
  filter: (typeof STRENGTHS)[number],
) {
  const game = await client.playByPlay(gameId);
  const final = FINAL_STATES.has(game.gameState);
  const shifts = parseShifts(await client.shiftCharts(gameId, final));
  if (shifts.length === 0) return { game, final, players: null, goalies: null };
  const shots = scoreShots(extractShots(game));
  return {
    game,
    final,
    players: playerGameTotals(game, shots, shifts, filter),
    goalies: goalieGameTotals(game, shots, shifts, filter),
  };
}

const MAX_LINES: Record<Unit, number> = { forwards: 12, defense: 9 };

const teamAbbrev = z
  .string()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter team abbreviation, such as TOR.")
  .describe("Team abbreviation, such as TOR.");

/** One line or pair, shaped for the model: names, time together, shares, and rates per 60. */
function lineRow(line: LineTotals, players: Map<number, { name: string; position: string }>) {
  const toi = line.toiSeconds;
  return {
    players: line.playerIds.map((id) => ({ playerId: id, ...(players.get(id) ?? { name: null, position: null }) })),
    toiMinutes: round(toi / 60, 1),
    games: line.games,
    onIce: { ...roundCounts(line.onIce), ...shares(line.onIce) },
    per60: {
      cf: per60(line.onIce.cf, toi),
      ca: per60(line.onIce.ca, toi),
      xgf: per60(line.onIce.xgf, toi),
      xga: per60(line.onIce.xga, toi),
      gf: per60(line.onIce.gf, toi),
      ga: per60(line.onIce.ga, toi),
    },
  };
}

/** The busiest units of one kind, by time together. */
function topLines(
  totals: TeamLines,
  unit: Unit,
  minToiMinutes: number,
  players: Map<number, { name: string; position: string }>,
) {
  return [...totals.lines.values()]
    .filter((l) => l.unit === unit && l.toiSeconds >= minToiMinutes * 60)
    .sort((a, b) => b.toiSeconds - a.toiSeconds)
    .slice(0, MAX_LINES[unit])
    .map((l) => lineRow(l, players));
}

const DANGER_NOTE = `Save percentage is split by danger, using each shot's xG: low below ${DANGER_THRESHOLDS.medium}, medium from ${DANGER_THRESHOLDS.medium} to below ${DANGER_THRESHOLDS.high}, and high from ${DANGER_THRESHOLDS.high} up.`;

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
        team: teamAbbrev,
        season,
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
      name: "find_player",
      description:
        "Find NHL players by name, active or retired. Returns player IDs, positions, and current or last teams. Use the player ID with get_player_metrics.",
      inputSchema: {
        name: z.string().min(2).describe("Full or partial player name, such as \"Matthews\"."),
      },
      handler: async ({ name }) => {
        const results = await client.searchPlayers(name, 10);
        return results.map((p) => ({
          playerId: Number(p.playerId),
          name: p.name,
          position: p.positionCode,
          team: p.teamAbbrev ?? p.lastTeamAbbrev,
          active: p.active,
          lastSeason: p.lastSeasonId,
        }));
      },
    }),
    defineTool({
      name: "get_game_player_metrics",
      description:
        `Get every player's metrics in one game at a game state. For skaters (players): time on ice (toiMinutes), on-ice shot attempts, unblocked attempts, shots, goals, and expected goals for and against with shares (cfPct, xgfPct), the skater's own shots (icf, iff, isf, goals, ixg), and rates per 60 minutes. On-ice means the player was on the ice when the shot happened, from the NHL's shift charts. For goalies: time in net, shots on goal against, goals against, save percentage (svPct), unblocked attempts against, expected goals against (xga), goals saved above expected (gsax = xga - goalsAgainst), and gsaxPer60. Empty-net shots count for no goalie. ${DANGER_NOTE}`,
      inputSchema: {
        gameId: z.number().int().describe("Game ID from get_games."),
        strength,
      },
      handler: async ({ gameId, strength }) => {
        const { game, players, goalies } = await gamePlayerTotals(client, gameId, strength);
        if (!players || !goalies) {
          throw new Error(`The NHL has no shift charts for game ${gameId} yet, so on-ice metrics are unavailable.`);
        }
        const order = [game.awayTeam.abbrev, game.homeTeam.abbrev];
        return {
          gameId: game.id,
          date: game.gameDate,
          state: game.gameState,
          strength,
          players: players
            .sort((a, b) => order.indexOf(a.team) - order.indexOf(b.team) || b.toiSeconds - a.toiSeconds)
            .map(playerRow),
          goalies: goalies
            .sort((a, b) => order.indexOf(a.team) - order.indexOf(b.team) || b.toiSeconds - a.toiSeconds)
            .map(goalieRow),
        };
      },
    }),
    defineTool({
      name: "get_player_metrics",
      description:
        "Get one skater's regular season. Returns official box-score totals for all situations (games, goals, assists, points, plus-minus, shots, time on ice) and, at the requested game state, time on ice, on-ice shot metrics and expected goals with shares, the skater's own shots and expected goals, and rates per 60 minutes. Games without NHL shift charts are left out of the on-ice metrics and counted in gamesMissingShifts. The first call for a season fetches two files for each game, which can take a minute.",
      inputSchema: {
        playerId: z.number().int().describe("Player ID from find_player."),
        season,
        strength,
      },
      handler: async ({ playerId, season, strength }) => {
        const { gameLog } = await client.playerGameLog(playerId, season);
        const games = [...gameLog].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
        let total: PlayerTotals | undefined;
        let measured = 0;
        const missingShifts: number[] = [];
        for (const g of games) {
          const { final, players } = await gamePlayerTotals(client, g.gameId, strength);
          if (!final) continue;
          if (!players) {
            missingShifts.push(g.gameId);
            continue;
          }
          measured++;
          const line = players.find((p) => p.playerId === playerId);
          if (!line) continue;
          total = total ? addPlayerTotals(total, line) : line;
        }
        const sum = (key: "goals" | "assists" | "points" | "plusMinus" | "powerPlayGoals" | "shots" | "pim") =>
          games.reduce((n, g) => n + g[key], 0);
        return {
          playerId,
          season,
          strength,
          firstGame: games[0]?.gameDate ?? null,
          lastGame: games.at(-1)?.gameDate ?? null,
          boxScore: {
            games: games.length,
            goals: sum("goals"),
            assists: sum("assists"),
            points: sum("points"),
            plusMinus: sum("plusMinus"),
            powerPlayGoals: sum("powerPlayGoals"),
            shots: sum("shots"),
            pim: sum("pim"),
            toiMinutes: round(games.reduce((n, g) => n + clockSeconds(g.toi), 0) / 60, 1),
          },
          gamesMeasured: measured,
          gamesMissingShifts: missingShifts,
          ...(total ? playerRow(total) : { onIce: null }),
        };
      },
    }),
    defineTool({
      name: "get_goalie_metrics",
      description:
        `Get one goalie's regular season. Returns official box-score totals for all situations (games, starts, wins, losses, overtime losses, shots against, goals against, save percentage, shutouts, time on ice) and, at the requested game state, time in net, shots on goal against, goals against, save percentage (svPct), unblocked attempts against, expected goals against (xga), goals saved above expected (gsax = xga - goalsAgainst; positive is better than expected), and gsaxPer60. Empty-net shots count for no goalie. ${DANGER_NOTE} Games without NHL shift charts are left out of the measured metrics and counted in gamesMissingShifts. The first call for a season fetches two files for each game, which can take a minute.`,
      inputSchema: {
        playerId: z.number().int().describe("Goalie's player ID from find_player."),
        season,
        strength,
      },
      handler: async ({ playerId, season, strength }) => {
        const { gameLog } = await client.goalieGameLog(playerId, season);
        const games = [...gameLog].sort((a, b) => a.gameDate.localeCompare(b.gameDate));
        let total: GoalieTotals | undefined;
        let measured = 0;
        const missingShifts: number[] = [];
        for (const g of games) {
          const { final, goalies } = await gamePlayerTotals(client, g.gameId, strength);
          if (!final) continue;
          if (!goalies) {
            missingShifts.push(g.gameId);
            continue;
          }
          measured++;
          const line = goalies.find((p) => p.playerId === playerId);
          if (!line) continue;
          total = total ? addGoalieTotals(total, line) : line;
        }
        const sum = (key: "gamesStarted" | "shotsAgainst" | "goalsAgainst" | "shutouts") =>
          games.reduce((n, g) => n + g[key], 0);
        const decisions = (d: string) => games.filter((g) => g.decision === d).length;
        return {
          playerId,
          season,
          strength,
          firstGame: games[0]?.gameDate ?? null,
          lastGame: games.at(-1)?.gameDate ?? null,
          boxScore: {
            games: games.length,
            gamesStarted: sum("gamesStarted"),
            wins: decisions("W"),
            losses: decisions("L"),
            otLosses: decisions("O"),
            shotsAgainst: sum("shotsAgainst"),
            goalsAgainst: sum("goalsAgainst"),
            svPct: savePct(sum("shotsAgainst"), sum("goalsAgainst")),
            shutouts: sum("shutouts"),
            toiMinutes: round(games.reduce((n, g) => n + clockSeconds(g.toi), 0) / 60, 1),
          },
          gamesMeasured: measured,
          gamesMissingShifts: missingShifts,
          ...(total ? goalieRow(total) : { shotsAgainst: null }),
        };
      },
    }),
    defineTool({
      name: "get_line_combinations",
      description:
        "Get a team's forward lines (three forwards) and defense pairs (two defensemen) for one game or one regular season, at a game state. For each unit: time on ice together, games together, on-ice shot attempts, unblocked attempts, shots, goals, and expected goals for and against with shares (cfPct, xgfPct), and rates per 60 minutes. Returns up to 12 lines and 9 pairs, most time together first. A second counts for a line only when exactly three forwards are on the ice, and for a pair only when exactly two defensemen are; coveragePct says how much of the team's time at the game state that covers. Pass gameId or season, not both. A season fetches two files for each game, which can take a minute the first time.",
      inputSchema: {
        team: teamAbbrev,
        gameId: z.number().int().optional().describe("Game ID from get_games, for one game."),
        season: season.optional(),
        strength,
        minToiMinutes: z
          .number()
          .min(0)
          .default(0)
          .describe("Leave out units with less time together than this, in minutes."),
      },
      handler: async ({ team, gameId, season, strength, minToiMinutes }) => {
        if ((gameId === undefined) === (season === undefined)) {
          throw new Error("Pass either gameId or season, not both.");
        }
        let gameIds: number[];
        if (gameId !== undefined) {
          gameIds = [gameId];
        } else {
          const schedule = await client.clubSchedule(team, season!);
          gameIds = schedule.games
            .filter((g) => g.gameType === 2 && FINAL_STATES.has(g.gameState))
            .map((g) => g.id);
        }

        let totals = emptyTeamLines();
        const players = new Map<number, { name: string; position: string }>();
        const missingShifts: number[] = [];
        let measured = 0;
        for (const id of gameIds) {
          const game = await client.playByPlay(id);
          const teams = [game.awayTeam.abbrev, game.homeTeam.abbrev];
          if (!teams.includes(team)) throw new Error(`${team} didn't play in game ${id}.`);
          const shifts = parseShifts(await client.shiftCharts(id, FINAL_STATES.has(game.gameState)));
          if (shifts.length === 0) {
            missingShifts.push(id);
            continue;
          }
          measured++;
          for (const p of game.rosterSpots) {
            players.set(p.playerId, { name: `${p.firstName.default} ${p.lastName.default}`, position: p.positionCode });
          }
          const shots = scoreShots(extractShots(game));
          totals = addTeamLines(totals, teamGameLines(game, shots, shifts, team, strength));
        }
        if (gameId !== undefined && measured === 0) {
          throw new Error(`The NHL has no shift charts for game ${gameId} yet, so lines are unavailable.`);
        }

        const pct = (seconds: number) =>
          totals.teamToiSeconds === 0 ? null : round((100 * seconds) / totals.teamToiSeconds, 1);
        return {
          team,
          ...(gameId !== undefined ? { gameId } : { season }),
          strength,
          gamesMeasured: measured,
          gamesMissingShifts: missingShifts,
          teamToiMinutes: round(totals.teamToiSeconds / 60, 1),
          coveragePct: {
            forwards: pct(totals.coveredSeconds.forwards),
            defense: pct(totals.coveredSeconds.defense),
          },
          forwardLines: topLines(totals, "forwards", minToiMinutes, players),
          defensePairs: topLines(totals, "defense", minToiMinutes, players),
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
