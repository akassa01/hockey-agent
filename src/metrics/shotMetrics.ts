import type { Shot } from "../nhl/shots.ts";

/** Game states, always from the named team's side. */
export const STRENGTHS = ["5v5", "even", "pp", "pk", "all"] as const;
export type StrengthFilter = (typeof STRENGTHS)[number];

/** A shot with its expected-goal value. `xg` is null for blocked shots and shots without coordinates. */
export type ScoredShot = Shot & { xg: number | null };

export interface Counts {
  cf: number;
  ca: number;
  ff: number;
  fa: number;
  sf: number;
  sa: number;
  gf: number;
  ga: number;
  xgf: number;
  xga: number;
}

export interface Shares {
  /** Corsi share: all shot attempts. */
  cfPct: number | null;
  /** Fenwick share: unblocked shot attempts. */
  ffPct: number | null;
  sfPct: number | null;
  gfPct: number | null;
  xgfPct: number | null;
}

export function emptyCounts(): Counts {
  return { cf: 0, ca: 0, ff: 0, fa: 0, sf: 0, sa: 0, gf: 0, ga: 0, xgf: 0, xga: 0 };
}

export function addCounts(a: Counts, b: Counts): Counts {
  const out = emptyCounts();
  for (const key of Object.keys(out) as Array<keyof Counts>) out[key] = a[key] + b[key];
  return out;
}

export function shares(c: Counts): Shares {
  const pct = (f: number, a: number) => (f + a === 0 ? null : round(100 * (f / (f + a)), 1));
  return {
    cfPct: pct(c.cf, c.ca),
    ffPct: pct(c.ff, c.fa),
    sfPct: pct(c.sf, c.sa),
    gfPct: pct(c.gf, c.ga),
    xgfPct: pct(c.xgf, c.xga),
  };
}

/** Rounds expected goals for display; counts stay exact. */
export function roundCounts(c: Counts): Counts {
  return { ...c, xgf: round(c.xgf, 2), xga: round(c.xga, 2) };
}

/** Skaters for the named team and its opponent at the time of a shot, or null if unknown. */
export function teamSkaters(shot: Shot, team: string): [number, number] | null {
  const match = shot.strength?.match(/^(\d)v(\d)$/);
  if (!match) return null;
  const shooter = Number(match[1]);
  const opponent = Number(match[2]);
  return shot.team === team ? [shooter, opponent] : [opponent, shooter];
}

export function matchesStrength(shot: Shot, team: string, filter: StrengthFilter): boolean {
  if (filter === "all") return true;
  const skaters = teamSkaters(shot, team);
  if (!skaters) return false;
  return matchesSkaters(filter, skaters[0], skaters[1], shot.emptyNet);
}

/** Whether a game state, from one team's side, passes a strength filter. */
export function matchesSkaters(
  filter: StrengthFilter,
  own: number,
  opp: number,
  emptyNet: boolean,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "5v5":
      return own === 5 && opp === 5 && !emptyNet;
    case "even":
      return own === opp;
    case "pp":
      return own > opp;
    case "pk":
      return own < opp;
  }
}

/** Shot counts for one team in one game, from that team's side. */
export function teamCounts(shots: ScoredShot[], team: string, filter: StrengthFilter): Counts {
  const c = emptyCounts();
  for (const shot of shots) {
    if (matchesStrength(shot, team, filter)) countShot(c, shot, team);
  }
  return c;
}

/** Adds one shot to `c`, from the named team's side. */
export function countShot(c: Counts, shot: ScoredShot, team: string): void {
  const unblocked = shot.result !== "blocked-shot";
  const onNet = shot.result === "goal" || shot.result === "shot-on-goal";
  const goal = shot.result === "goal";
  const xg = shot.xg ?? 0;
  if (shot.team === team) {
    c.cf++;
    if (unblocked) c.ff++;
    if (onNet) c.sf++;
    if (goal) c.gf++;
    c.xgf += xg;
  } else {
    c.ca++;
    if (unblocked) c.fa++;
    if (onNet) c.sa++;
    if (goal) c.ga++;
    c.xga += xg;
  }
}

export interface ShooterLine {
  playerId: number;
  name: string | null;
  team: string;
  /** Individual shot attempts, unblocked attempts, shots on goal, goals, and expected goals. */
  icf: number;
  iff: number;
  isf: number;
  goals: number;
  ixg: number;
}

/** Individual shooting totals, sorted by expected goals. */
export function shooterLines(
  shots: ScoredShot[],
  filter: StrengthFilter,
  team?: string,
): ShooterLine[] {
  const lines = new Map<number, ShooterLine>();
  for (const shot of shots) {
    if (shot.shooterId === null) continue;
    if (team && shot.team !== team) continue;
    if (!matchesStrength(shot, shot.team, filter)) continue;
    const line = lines.get(shot.shooterId) ?? {
      playerId: shot.shooterId,
      name: shot.shooter,
      team: shot.team,
      icf: 0,
      iff: 0,
      isf: 0,
      goals: 0,
      ixg: 0,
    };
    line.icf++;
    if (shot.result !== "blocked-shot") line.iff++;
    if (shot.result === "goal" || shot.result === "shot-on-goal") line.isf++;
    if (shot.result === "goal") line.goals++;
    line.ixg += shot.xg ?? 0;
    lines.set(shot.shooterId, line);
  }
  return [...lines.values()]
    .map((l) => ({ ...l, ixg: round(l.ixg, 2) }))
    .sort((a, b) => b.ixg - a.ixg || b.icf - a.icf);
}

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}
