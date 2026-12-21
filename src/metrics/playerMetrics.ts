import { onIceAt, type Shift } from "../nhl/shifts.ts";
import type { PlayByPlay } from "../nhl/types.ts";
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

export interface Individual {
  /** Individual shot attempts, unblocked attempts, shots on goal, goals, and expected goals. */
  icf: number;
  iff: number;
  isf: number;
  goals: number;
  ixg: number;
}

/** One skater's totals at one game state: time on ice, on-ice counts, and their own shots. */
export interface PlayerTotals {
  playerId: number;
  name: string | null;
  team: string;
  position: string | null;
  /** Seconds on the ice at the game state. */
  toiSeconds: number;
  /** Shots for and against the player's team while the player was on the ice. */
  onIce: Counts;
  individual: Individual;
}

export function emptyIndividual(): Individual {
  return { icf: 0, iff: 0, isf: 0, goals: 0, ixg: 0 };
}

/** Skaters and goalies on the ice for each team, second by second. */
export interface IceState {
  skaters: Map<string, Int8Array>;
  goalies: Map<string, Int8Array>;
}

/**
 * Counts who is on the ice for each second of a game. Second `s` covers the time from
 * `s - 1` to `s`, matching `onIceAt`.
 */
export function iceState(shifts: Shift[], goalieIds: ReadonlySet<number>, teams: string[]): IceState {
  const length = Math.max(0, ...shifts.map((s) => s.end)) + 1;
  const state: IceState = { skaters: new Map(), goalies: new Map() };
  for (const team of teams) {
    state.skaters.set(team, new Int8Array(length));
    state.goalies.set(team, new Int8Array(length));
  }
  for (const shift of shifts) {
    const counts = (goalieIds.has(shift.playerId) ? state.goalies : state.skaters).get(shift.team);
    if (!counts) continue;
    for (let s = shift.start + 1; s <= shift.end; s++) counts[s]!++;
  }
  return state;
}

/** Seconds of a shift spent at a game state, from the shift's team's side. */
export function secondsAtState(
  state: IceState,
  shift: Shift,
  opponent: string,
  filter: StrengthFilter,
): number {
  const own = state.skaters.get(shift.team);
  const opp = state.skaters.get(opponent);
  const ownGoalie = state.goalies.get(shift.team);
  const oppGoalie = state.goalies.get(opponent);
  if (!own || !opp || !ownGoalie || !oppGoalie) return 0;
  let seconds = 0;
  for (let s = shift.start + 1; s <= shift.end; s++) {
    const emptyNet = ownGoalie[s] === 0 || oppGoalie[s] === 0;
    if (matchesSkaters(filter, own[s]!, opp[s]!, emptyNet)) seconds++;
  }
  return seconds;
}

/** The last period with plays, leaving out the shootout. Shootout shifts, if any, sit past it. */
export function lastPlayedPeriod(game: PlayByPlay): number {
  return Math.max(
    0,
    ...game.plays.filter((p) => p.periodDescriptor.periodType !== "SO").map((p) => p.periodDescriptor.number),
  );
}

/** Player IDs listed as goalies on the game roster. */
export function goalieIdsOf(game: PlayByPlay): Set<number> {
  return new Set(game.rosterSpots.filter((p) => p.positionCode === "G").map((p) => p.playerId));
}

/**
 * Per-skater totals for one game at one game state.
 *
 * Time on ice uses skater counts from the shift charts. Shot strength uses the play-by-play
 * situation code, as the team tools do. The two can disagree for a second or two around
 * penalties.
 */
export function playerGameTotals(
  game: PlayByPlay,
  shots: ScoredShot[],
  shifts: Shift[],
  filter: StrengthFilter,
): PlayerTotals[] {
  const teams = [game.awayTeam.abbrev, game.homeTeam.abbrev];
  const roster = new Map(game.rosterSpots.map((p) => [p.playerId, p]));
  const goalieIds = goalieIdsOf(game);
  const lastPeriod = lastPlayedPeriod(game);
  const skaterShifts = shifts.filter((s) => s.period <= lastPeriod);
  const state = iceState(skaterShifts, goalieIds, teams);

  const totals = new Map<number, PlayerTotals>();
  const lineFor = (playerId: number, team: string): PlayerTotals => {
    let line = totals.get(playerId);
    if (!line) {
      const spot = roster.get(playerId);
      line = {
        playerId,
        name: spot ? `${spot.firstName.default} ${spot.lastName.default}` : null,
        team,
        position: spot?.positionCode ?? null,
        toiSeconds: 0,
        onIce: emptyCounts(),
        individual: emptyIndividual(),
      };
      totals.set(playerId, line);
    }
    return line;
  };

  for (const shift of skaterShifts) {
    if (goalieIds.has(shift.playerId)) continue;
    const opponent = teams.find((t) => t !== shift.team);
    if (!opponent) continue;
    lineFor(shift.playerId, shift.team).toiSeconds += secondsAtState(state, shift, opponent, filter);
  }

  for (const shot of shots) {
    for (const shift of skaterShifts) {
      if (goalieIds.has(shift.playerId) || !onIceAt(shift, shot.gameSeconds)) continue;
      if (!matchesStrength(shot, shift.team, filter)) continue;
      countShot(lineFor(shift.playerId, shift.team).onIce, shot, shift.team);
    }
  }

  for (const shot of shots) {
    if (shot.shooterId === null || goalieIds.has(shot.shooterId)) continue;
    if (!matchesStrength(shot, shot.team, filter)) continue;
    const ind = lineFor(shot.shooterId, shot.team).individual;
    ind.icf++;
    if (shot.result !== "blocked-shot") ind.iff++;
    if (shot.result === "goal" || shot.result === "shot-on-goal") ind.isf++;
    if (shot.result === "goal") ind.goals++;
    ind.ixg += shot.xg ?? 0;
  }

  return [...totals.values()];
}

/** Sums one player's totals across games. */
export function addPlayerTotals(a: PlayerTotals, b: PlayerTotals): PlayerTotals {
  return {
    ...a,
    team: b.team,
    toiSeconds: a.toiSeconds + b.toiSeconds,
    onIce: addCounts(a.onIce, b.onIce),
    individual: {
      icf: a.individual.icf + b.individual.icf,
      iff: a.individual.iff + b.individual.iff,
      isf: a.individual.isf + b.individual.isf,
      goals: a.individual.goals + b.individual.goals,
      ixg: a.individual.ixg + b.individual.ixg,
    },
  };
}

/** A count per 60 minutes on the ice, or null with no time on ice. */
export function per60(count: number, toiSeconds: number): number | null {
  return toiSeconds === 0 ? null : Math.round((count / toiSeconds) * 3600 * 100) / 100;
}
