import type { Shift } from "../nhl/shifts.ts";
import type { PlayByPlay } from "../nhl/types.ts";
import {
  goalieIdsOf,
  iceState,
  lastPlayedPeriod,
  per60,
  secondsAtState,
} from "./playerMetrics.ts";
import { matchesStrength, type ScoredShot, type StrengthFilter } from "./shotMetrics.ts";

/**
 * Danger bins by expected goals, the same cut points MoneyPuck uses: low below 0.08,
 * medium from 0.08 to below 0.20, and high from 0.20 up.
 */
export const DANGER_THRESHOLDS = { medium: 0.08, high: 0.2 } as const;
export const DANGERS = ["low", "medium", "high"] as const;
export type Danger = (typeof DANGERS)[number];

export function dangerOf(xg: number): Danger {
  if (xg >= DANGER_THRESHOLDS.high) return "high";
  if (xg >= DANGER_THRESHOLDS.medium) return "medium";
  return "low";
}

/** Shots against a goalie in one danger bin. */
export interface DangerCounts {
  /** Shots on goal, goals included. */
  shots: number;
  goals: number;
  /** Unblocked attempts: shots on goal, goals, and misses. */
  unblocked: number;
  xga: number;
}

/** One goalie's totals at one game state. */
export interface GoalieTotals {
  playerId: number;
  name: string | null;
  team: string;
  /** Seconds in net at the game state, from the shift charts. */
  toiSeconds: number;
  /** Shots on goal faced, goals included. */
  shotsAgainst: number;
  goalsAgainst: number;
  /** Unblocked attempts faced: shots on goal, goals, and misses. */
  unblockedAgainst: number;
  /** Expected goals on unblocked attempts faced. */
  xga: number;
  /** Unblocked shots with no xG because the NHL gave no coordinates. They count in the totals above, not in a danger bin. */
  unscored: number;
  danger: Record<Danger, DangerCounts>;
}

function emptyDanger(): DangerCounts {
  return { shots: 0, goals: 0, unblocked: 0, xga: 0 };
}

export function emptyGoalieTotals(playerId: number, name: string | null, team: string): GoalieTotals {
  return {
    playerId,
    name,
    team,
    toiSeconds: 0,
    shotsAgainst: 0,
    goalsAgainst: 0,
    unblockedAgainst: 0,
    xga: 0,
    unscored: 0,
    danger: { low: emptyDanger(), medium: emptyDanger(), high: emptyDanger() },
  };
}

/**
 * Per-goalie totals for one game at one game state.
 *
 * Each shot goes to the goalie the play-by-play names in net (`goalieId`). Empty-net shots
 * name no goalie, so they count for nobody. Blocked shots never reach the goalie and are left
 * out. Game state is from the goalie's team's side. Time in net comes from the shift charts.
 */
export function goalieGameTotals(
  game: PlayByPlay,
  shots: ScoredShot[],
  shifts: Shift[],
  filter: StrengthFilter,
): GoalieTotals[] {
  const teamAbbrev = new Map([
    [game.homeTeam.id, game.homeTeam.abbrev],
    [game.awayTeam.id, game.awayTeam.abbrev],
  ]);
  const teams = [game.awayTeam.abbrev, game.homeTeam.abbrev];
  const goalieIds = goalieIdsOf(game);
  const roster = new Map(game.rosterSpots.map((p) => [p.playerId, p]));

  const totals = new Map<number, GoalieTotals>();
  const lineFor = (playerId: number, fallbackTeam: string): GoalieTotals => {
    let line = totals.get(playerId);
    if (!line) {
      const spot = roster.get(playerId);
      const team = (spot && teamAbbrev.get(spot.teamId)) || fallbackTeam;
      line = emptyGoalieTotals(
        playerId,
        spot ? `${spot.firstName.default} ${spot.lastName.default}` : null,
        team,
      );
      totals.set(playerId, line);
    }
    return line;
  };

  const lastPeriod = lastPlayedPeriod(game);
  const played = shifts.filter((s) => s.period <= lastPeriod);
  const state = iceState(played, goalieIds, teams);
  for (const shift of played) {
    if (!goalieIds.has(shift.playerId)) continue;
    const opponent = teams.find((t) => t !== shift.team);
    if (!opponent) continue;
    lineFor(shift.playerId, shift.team).toiSeconds += secondsAtState(state, shift, opponent, filter);
  }

  for (const shot of shots) {
    if (shot.goalieId === null || shot.result === "blocked-shot") continue;
    const defending = teams.find((t) => t !== shot.team);
    if (!defending || !matchesStrength(shot, defending, filter)) continue;
    const line = lineFor(shot.goalieId, defending);
    const onNet = shot.result === "goal" || shot.result === "shot-on-goal";
    const goal = shot.result === "goal";
    line.unblockedAgainst++;
    if (onNet) line.shotsAgainst++;
    if (goal) line.goalsAgainst++;
    if (shot.xg === null) {
      line.unscored++;
      continue;
    }
    line.xga += shot.xg;
    const bin = line.danger[dangerOf(shot.xg)];
    bin.unblocked++;
    if (onNet) bin.shots++;
    if (goal) bin.goals++;
    bin.xga += shot.xg;
  }

  return [...totals.values()];
}

function addDanger(a: DangerCounts, b: DangerCounts): DangerCounts {
  return {
    shots: a.shots + b.shots,
    goals: a.goals + b.goals,
    unblocked: a.unblocked + b.unblocked,
    xga: a.xga + b.xga,
  };
}

/** Sums one goalie's totals across games. */
export function addGoalieTotals(a: GoalieTotals, b: GoalieTotals): GoalieTotals {
  return {
    ...a,
    team: b.team,
    toiSeconds: a.toiSeconds + b.toiSeconds,
    shotsAgainst: a.shotsAgainst + b.shotsAgainst,
    goalsAgainst: a.goalsAgainst + b.goalsAgainst,
    unblockedAgainst: a.unblockedAgainst + b.unblockedAgainst,
    xga: a.xga + b.xga,
    unscored: a.unscored + b.unscored,
    danger: {
      low: addDanger(a.danger.low, b.danger.low),
      medium: addDanger(a.danger.medium, b.danger.medium),
      high: addDanger(a.danger.high, b.danger.high),
    },
  };
}

/** Save percentage as a fraction to 3 decimals, such as 0.912, or null with no shots. */
export function savePct(shots: number, goals: number): number | null {
  return shots === 0 ? null : round((shots - goals) / shots, 3);
}

/** A goalie's totals, shaped for the model: save percentages, GSAx, and rounded xG. */
export function goalieRow(t: GoalieTotals) {
  const gsax = t.xga - t.goalsAgainst;
  const bin = (d: DangerCounts) => ({
    shots: d.shots,
    goals: d.goals,
    svPct: savePct(d.shots, d.goals),
    xga: round(d.xga, 2),
  });
  return {
    playerId: t.playerId,
    name: t.name,
    team: t.team,
    toiMinutes: round(t.toiSeconds / 60, 1),
    shotsAgainst: t.shotsAgainst,
    goalsAgainst: t.goalsAgainst,
    svPct: savePct(t.shotsAgainst, t.goalsAgainst),
    unblockedAgainst: t.unblockedAgainst,
    xga: round(t.xga, 2),
    gsax: round(gsax, 2),
    gsaxPer60: per60(gsax, t.toiSeconds),
    unscored: t.unscored,
    danger: { low: bin(t.danger.low), medium: bin(t.danger.medium), high: bin(t.danger.high) },
  };
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
