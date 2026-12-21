import { SHIFT_TYPE_CODE, type ShiftChart } from "./types.ts";

export interface Shift {
  playerId: number;
  team: string;
  period: number;
  /** Seconds since the start of the game, on the same clock as `Shot.gameSeconds`. */
  start: number;
  end: number;
}

function periodSeconds(period: number, clock: string): number {
  const [min = 0, sec = 0] = clock.split(":").map(Number);
  return (period - 1) * 1200 + min * 60 + sec;
}

/**
 * Turns a shift chart into shifts on the game clock. Skips goal markers and empty shifts.
 * The NHL sometimes lists a player twice for the same stretch, so overlapping shifts for one
 * player merge into one.
 */
export function parseShifts(chart: ShiftChart): Shift[] {
  const shifts: Shift[] = [];
  for (const row of chart.data) {
    if (row.typeCode !== SHIFT_TYPE_CODE || !row.startTime || !row.endTime) continue;
    const start = periodSeconds(row.period, row.startTime);
    const end = periodSeconds(row.period, row.endTime);
    if (end <= start) continue;
    shifts.push({ playerId: row.playerId, team: row.teamAbbrev, period: row.period, start, end });
  }
  return mergeOverlaps(shifts);
}

/** Merges each player's overlapping shifts, keeping the first-seen order of the rest. */
function mergeOverlaps(shifts: Shift[]): Shift[] {
  const sorted = shifts
    .map((shift, index) => ({ shift: { ...shift }, index }))
    .sort((a, b) => a.shift.playerId - b.shift.playerId || a.shift.start - b.shift.start);
  const kept: Array<{ shift: Shift; index: number }> = [];
  for (const item of sorted) {
    const last = kept.at(-1);
    if (last && last.shift.playerId === item.shift.playerId && item.shift.start < last.shift.end) {
      last.shift.end = Math.max(last.shift.end, item.shift.end);
    } else {
      kept.push(item);
    }
  }
  return kept.sort((a, b) => a.index - b.index).map((k) => k.shift);
}

/**
 * Whether a player on this shift was on the ice for an event at `seconds`.
 * A player coming off at that second is on the ice; a player coming on is not.
 */
export function onIceAt(shift: Shift, seconds: number): boolean {
  return shift.start < seconds && seconds <= shift.end;
}
