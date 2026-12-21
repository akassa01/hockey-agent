import { describe, expect, it } from "vitest";
import { addTeamLines, teamGameLines } from "../src/metrics/lineMetrics.ts";
import type { ScoredShot } from "../src/metrics/shotMetrics.ts";
import { parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import type { Play, PlayByPlay, ShiftChartRow } from "../src/nhl/types.ts";

const CHI = 16;
const OTT = 9;

function spot(teamId: number, playerId: number, positionCode: string) {
  return { teamId, playerId, firstName: { default: "P" }, lastName: { default: String(playerId) }, positionCode };
}

function shot(eventId: number, time: string, teamId: number, result: string, shooter: number): Play {
  return {
    eventId,
    periodDescriptor: { number: 1, periodType: "REG" },
    timeInPeriod: time,
    situationCode: "1551",
    homeTeamDefendingSide: "left",
    typeDescKey: result,
    details: { xCoord: teamId === OTT ? 70 : -70, yCoord: 0, shotType: "wrist", eventOwnerTeamId: teamId, shootingPlayerId: shooter },
  };
}

/**
 * Chicago rolls forward line A (1, 2, 3) for 0:00-1:00 and 2:00-3:00, line B (4, 5, 6) for
 * 1:00-2:00, pair A (11, 12) for 0:00-1:30, and pair B (13, 14) for 1:30-3:00. From 3:00 to
 * 4:00 it has four forwards and one defenseman on, which is no line and no pair.
 */
const lineGame: PlayByPlay = {
  id: 2,
  gameDate: "2026-12-19",
  gameState: "OFF",
  awayTeam: { id: CHI, abbrev: "CHI" },
  homeTeam: { id: OTT, abbrev: "OTT" },
  rosterSpots: [
    spot(CHI, 1, "C"), spot(CHI, 2, "L"), spot(CHI, 3, "R"),
    spot(CHI, 4, "C"), spot(CHI, 5, "L"), spot(CHI, 6, "R"),
    spot(CHI, 11, "D"), spot(CHI, 12, "D"), spot(CHI, 13, "D"), spot(CHI, 14, "D"),
    spot(CHI, 30, "G"),
    spot(OTT, 41, "C"), spot(OTT, 42, "L"), spot(OTT, 43, "R"), spot(OTT, 44, "D"), spot(OTT, 45, "D"),
    spot(OTT, 50, "G"),
  ],
  plays: [
    shot(1, "00:30", CHI, "shot-on-goal", 1),
    // At 1:00 line A comes off and line B comes on. The shot belongs to line A.
    shot(2, "01:00", CHI, "missed-shot", 2),
    shot(3, "01:15", OTT, "goal", 41),
    // No Chicago unit is on the ice at 3:30.
    shot(4, "03:30", CHI, "shot-on-goal", 4),
  ],
};

const row = (playerId: number, team: string, start: string, end: string): ShiftChartRow => ({
  playerId, teamAbbrev: team, period: 1, startTime: start, endTime: end, typeCode: 517,
});

const shifts = parseShifts({
  data: [
    ...[1, 2, 3].flatMap((id) => [row(id, "CHI", "00:00", "01:00"), row(id, "CHI", "02:00", "03:00")]),
    ...[4, 5, 6].map((id) => row(id, "CHI", "01:00", "02:00")),
    ...[11, 12].map((id) => row(id, "CHI", "00:00", "01:30")),
    ...[13, 14].map((id) => row(id, "CHI", "01:30", "03:00")),
    ...[1, 2, 4, 5, 11].map((id) => row(id, "CHI", "03:00", "04:00")),
    ...[41, 42, 43, 44, 45].map((id) => row(id, "OTT", "00:00", "04:00")),
    row(30, "CHI", "00:00", "20:00"),
    row(50, "OTT", "00:00", "20:00"),
  ],
});

const shots: ScoredShot[] = extractShots(lineGame).map((s) => ({ ...s, xg: 0.1 }));
const lines = teamGameLines(lineGame, shots, shifts, "CHI", "5v5");
const unit = (key: string) => lines.lines.get(key)!;

describe("teamGameLines", () => {
  it("counts time together for each forward line and defense pair", () => {
    expect(unit("forwards:1-2-3").toiSeconds).toBe(120);
    expect(unit("forwards:4-5-6").toiSeconds).toBe(60);
    expect(unit("defense:11-12").toiSeconds).toBe(90);
    expect(unit("defense:13-14").toiSeconds).toBe(90);
    expect(lines.lines.size).toBe(4);
  });

  it("reports how much of the team's time lines and pairs cover", () => {
    expect(lines.teamToiSeconds).toBe(240);
    expect(lines.coveredSeconds).toEqual({ forwards: 180, defense: 180 });
  });

  it("credits shots to the units on the ice, using the shift-change rule", () => {
    expect(unit("forwards:1-2-3").onIce).toMatchObject({ cf: 2, ff: 2, sf: 1, ca: 0 });
    expect(unit("forwards:4-5-6").onIce).toMatchObject({ cf: 0, ca: 1, ga: 1 });
    expect(unit("defense:11-12").onIce).toMatchObject({ cf: 2, ca: 1, ga: 1, xgf: 0.2 });
    expect(unit("defense:13-14").onIce).toMatchObject({ cf: 0, ca: 0 });
  });

  it("counts nothing outside the game state", () => {
    const pp = teamGameLines(lineGame, shots, shifts, "CHI", "pp");
    expect(pp.teamToiSeconds).toBe(0);
    expect(pp.lines.size).toBe(0);
  });

  it("returns nothing for a team that didn't play", () => {
    expect(teamGameLines(lineGame, shots, shifts, "TOR", "5v5").lines.size).toBe(0);
  });
});

describe("addTeamLines", () => {
  it("sums the same units across games", () => {
    const two = addTeamLines(lines, lines);
    expect(two.teamToiSeconds).toBe(480);
    expect(two.lines.get("forwards:1-2-3")).toMatchObject({ toiSeconds: 240, games: 2, onIce: { cf: 4 } });
    // The first game's totals stay as they were.
    expect(unit("forwards:1-2-3").toiSeconds).toBe(120);
  });
});
