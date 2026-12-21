import type { Shift } from "../nhl/shifts.ts";
import type { PlayByPlay } from "../nhl/types.ts";
import { goalieIdsOf, iceState, lastPlayedPeriod } from "./playerMetrics.ts";
import {
  addCounts,
  type Counts,
  countShot,
  emptyCounts,
  matchesSkaters,
  matchesStrength,
  type ScoredShot,
  type StrengthFilter,
} from "./shotMetrics.ts";

/** A forward line is exactly three forwards on the ice; a defense pair is exactly two defensemen. */
export type Unit = "forwards" | "defense";

export interface LineTotals {
  unit: Unit;
  /** Player IDs, sorted ascending, so the same unit has the same key in every game. */
  playerIds: number[];
  /** Seconds the whole unit was on the ice together at the game state. */
  toiSeconds: number;
  /** Games in which the unit played together at the game state. */
  games: number;
  /** Shots for and against the team while the whole unit was on the ice. */
  onIce: Counts;
}

export interface TeamLines {
  /** Seconds the team spent at the game state, whoever was on the ice. */
  teamToiSeconds: number;
  /** Seconds with exactly three forwards on the ice, and with exactly two defensemen. */
  coveredSeconds: Record<Unit, number>;
  lines: Map<string, LineTotals>;
}

export function emptyTeamLines(): TeamLines {
  return { teamToiSeconds: 0, coveredSeconds: { forwards: 0, defense: 0 }, lines: new Map() };
}

const FORWARD_POSITIONS: ReadonlySet<string> = new Set(["C", "L", "R"]);

function lineKey(unit: Unit, ids: number[]): string {
  return `${unit}:${ids.join("-")}`;
}

/**
 * Forward lines and defense pairs for one team in one game, at one game state.
 *
 * A second counts for a forward line only when exactly three of the team's forwards are on
 * the ice, and for a defense pair only when exactly two defensemen are. Positions come from
 * the game roster. Shots use the same on-ice rule and strength filter as the player tools.
 */
export function teamGameLines(
  game: PlayByPlay,
  shots: ScoredShot[],
  shifts: Shift[],
  team: string,
  filter: StrengthFilter,
): TeamLines {
  const teams = [game.awayTeam.abbrev, game.homeTeam.abbrev];
  const opponent = teams.find((t) => t !== team);
  const result = emptyTeamLines();
  if (!opponent || !teams.includes(team)) return result;

  const positions = new Map(game.rosterSpots.map((p) => [p.playerId, p.positionCode]));
  const goalieIds = goalieIdsOf(game);
  const lastPeriod = lastPlayedPeriod(game);
  const played = shifts.filter((s) => s.period <= lastPeriod);
  const state = iceState(played, goalieIds, teams);
  const length = state.skaters.get(team)!.length;

  // Who on this team is on the ice each second, split by unit.
  const forwards: number[][] = Array.from({ length }, () => []);
  const defense: number[][] = Array.from({ length }, () => []);
  for (const shift of played) {
    if (shift.team !== team || goalieIds.has(shift.playerId)) continue;
    const position = positions.get(shift.playerId);
    const slots = position === "D" ? defense : position && FORWARD_POSITIONS.has(position) ? forwards : null;
    if (!slots) continue;
    for (let s = shift.start + 1; s <= shift.end; s++) slots[s]!.push(shift.playerId);
  }

  const unitsAt = (s: number): Array<[Unit, number[]]> => {
    const units: Array<[Unit, number[]]> = [];
    if (forwards[s]!.length === 3) units.push(["forwards", [...forwards[s]!].sort((a, b) => a - b)]);
    if (defense[s]!.length === 2) units.push(["defense", [...defense[s]!].sort((a, b) => a - b)]);
    return units;
  };

  const lineFor = (unit: Unit, ids: number[]): LineTotals => {
    const key = lineKey(unit, ids);
    let line = result.lines.get(key);
    if (!line) {
      line = { unit, playerIds: ids, toiSeconds: 0, games: 1, onIce: emptyCounts() };
      result.lines.set(key, line);
    }
    return line;
  };

  const own = state.skaters.get(team)!;
  const opp = state.skaters.get(opponent)!;
  const ownGoalie = state.goalies.get(team)!;
  const oppGoalie = state.goalies.get(opponent)!;
  for (let s = 1; s < length; s++) {
    if (own[s] === 0) continue;
    const emptyNet = ownGoalie[s] === 0 || oppGoalie[s] === 0;
    if (!matchesSkaters(filter, own[s]!, opp[s]!, emptyNet)) continue;
    result.teamToiSeconds++;
    for (const [unit, ids] of unitsAt(s)) {
      result.coveredSeconds[unit]++;
      lineFor(unit, ids).toiSeconds++;
    }
  }

  for (const shot of shots) {
    if (shot.gameSeconds >= length || !matchesStrength(shot, team, filter)) continue;
    for (const [unit, ids] of unitsAt(shot.gameSeconds)) {
      countShot(lineFor(unit, ids).onIce, shot, team);
    }
  }

  return result;
}

/** Adds one game's lines into a running total. */
export function addTeamLines(total: TeamLines, game: TeamLines): TeamLines {
  const lines = new Map(total.lines);
  for (const [key, line] of game.lines) {
    const prior = lines.get(key);
    lines.set(
      key,
      prior
        ? {
            ...prior,
            toiSeconds: prior.toiSeconds + line.toiSeconds,
            games: prior.games + line.games,
            onIce: addCounts(prior.onIce, line.onIce),
          }
        : line,
    );
  }
  return {
    teamToiSeconds: total.teamToiSeconds + game.teamToiSeconds,
    coveredSeconds: {
      forwards: total.coveredSeconds.forwards + game.coveredSeconds.forwards,
      defense: total.coveredSeconds.defense + game.coveredSeconds.defense,
    },
    lines,
  };
}
