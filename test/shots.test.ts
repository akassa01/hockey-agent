import { describe, expect, it } from "vitest";
import { decodeSituation, extractShots, normalizeCoords, shotGeometry } from "../src/nhl/shots.ts";
import type { PlayByPlay } from "../src/nhl/types.ts";

describe("decodeSituation", () => {
  it("reads even strength", () => {
    expect(decodeSituation("1551", true)).toEqual({ strength: "5v5", emptyNet: false });
  });

  it("reads a home power play from both sides", () => {
    expect(decodeSituation("1451", true)).toEqual({ strength: "5v4", emptyNet: false });
    expect(decodeSituation("1451", false)).toEqual({ strength: "4v5", emptyNet: false });
  });

  it("flags an empty net on the opponent's side only", () => {
    expect(decodeSituation("0651", true)).toEqual({ strength: "5v6", emptyNet: true });
    expect(decodeSituation("0651", false)).toEqual({ strength: "6v5", emptyNet: false });
  });

  it("rejects malformed codes", () => {
    expect(decodeSituation("155", true)).toBeNull();
  });
});

describe("normalizeCoords", () => {
  it("keeps coordinates when the shooter attacks right", () => {
    expect(normalizeCoords(80, 10, true, "left")).toEqual({ x: 80, y: 10 });
  });

  it("flips coordinates when the shooter attacks left", () => {
    expect(normalizeCoords(-80, 10, false, "left")).toEqual({ x: 80, y: -10 });
    expect(normalizeCoords(-80, 10, true, "right")).toEqual({ x: 80, y: -10 });
  });
});

const game: PlayByPlay = {
  id: 1,
  gameDate: "2026-12-18",
  gameState: "OFF",
  awayTeam: { id: 16, abbrev: "CHI" },
  homeTeam: { id: 9, abbrev: "OTT" },
  rosterSpots: [
    { teamId: 16, playerId: 100, firstName: { default: "Away" }, lastName: { default: "Shooter" }, positionCode: "C" },
    { teamId: 9, playerId: 200, firstName: { default: "Home" }, lastName: { default: "Scorer" }, positionCode: "L" },
  ],
  plays: [
    {
      eventId: 1,
      periodDescriptor: { number: 1, periodType: "REG" },
      timeInPeriod: "00:00",
      typeDescKey: "faceoff",
    },
    {
      eventId: 2,
      periodDescriptor: { number: 1, periodType: "REG" },
      timeInPeriod: "01:15",
      situationCode: "1551",
      homeTeamDefendingSide: "left",
      typeDescKey: "shot-on-goal",
      details: { xCoord: -53, yCoord: -35, shotType: "wrist", eventOwnerTeamId: 16, shootingPlayerId: 100, goalieInNetId: 300 },
    },
    {
      eventId: 3,
      periodDescriptor: { number: 2, periodType: "REG" },
      timeInPeriod: "10:00",
      situationCode: "1451",
      homeTeamDefendingSide: "right",
      typeDescKey: "goal",
      details: { xCoord: -75, yCoord: 4, shotType: "snap", eventOwnerTeamId: 9, scoringPlayerId: 200 },
    },
  ],
};

describe("extractShots", () => {
  const shots = extractShots(game);

  it("keeps only shot attempts", () => {
    expect(shots.map((s) => s.eventId)).toEqual([2, 3]);
  });

  it("builds a compact row for an away shot", () => {
    expect(shots[0]).toEqual({
      eventId: 2,
      period: 1,
      timeInPeriod: "01:15",
      gameSeconds: 75,
      team: "CHI",
      result: "shot-on-goal",
      shotType: "wrist",
      shooterId: 100,
      shooter: "Away Shooter",
      goalieId: 300,
      strength: "5v5",
      emptyNet: false,
      x: 53,
      y: 35,
      distance: 50.2,
      angle: 44.2,
      rebound: false,
      reboundOf: null,
      reboundGap: null,
      rush: false,
    });
  });

  it("uses the scorer for goals and decodes the power play", () => {
    expect(shots[1]).toMatchObject({ team: "OTT", shooter: "Home Scorer", strength: "5v4", x: 75, y: -4 });
  });
});

describe("shotGeometry", () => {
  it("measures a shot from straight in front", () => {
    expect(shotGeometry(79, 0)).toEqual({ distance: 10, angle: 0 });
  });

  it("measures a shot from behind the goal line as over 90 degrees", () => {
    expect(shotGeometry(95, 5).angle).toBeGreaterThan(90);
  });
});

describe("rebound and rush flags", () => {
  const base = {
    periodDescriptor: { number: 1, periodType: "REG" },
    situationCode: "1551",
    homeTeamDefendingSide: "left" as const,
  };
  const sequence: PlayByPlay = {
    ...game,
    plays: [
      // Home takeaway in its own zone (x = -60 normalized for home), then a shot 3 seconds later.
      { ...base, eventId: 10, timeInPeriod: "05:00", typeDescKey: "takeaway", details: { xCoord: -60, yCoord: 0, eventOwnerTeamId: 9 } },
      { ...base, eventId: 11, timeInPeriod: "05:03", typeDescKey: "shot-on-goal", details: { xCoord: 70, yCoord: 0, eventOwnerTeamId: 9, shootingPlayerId: 200 } },
      // A second home shot 2 seconds after the first is a rebound.
      { ...base, eventId: 12, timeInPeriod: "05:05", typeDescKey: "goal", details: { xCoord: 85, yCoord: 2, eventOwnerTeamId: 9, scoringPlayerId: 200 } },
      // An away shot 2 seconds later isn't a rebound for the away team.
      { ...base, eventId: 13, timeInPeriod: "05:07", typeDescKey: "missed-shot", details: { xCoord: -70, yCoord: 0, eventOwnerTeamId: 16, shootingPlayerId: 100 } },
      // Shootout attempts are skipped.
      { ...base, periodDescriptor: { number: 5, periodType: "SO" }, eventId: 14, timeInPeriod: "00:00", typeDescKey: "goal", details: { xCoord: 80, yCoord: 0, eventOwnerTeamId: 9, scoringPlayerId: 200 } },
    ],
  };
  const shots = extractShots(sequence);

  it("flags a rush after a takeaway outside the offensive zone", () => {
    expect(shots[0]).toMatchObject({ eventId: 11, rush: true, rebound: false });
  });

  it("flags a rebound for the same team within 3 seconds", () => {
    expect(shots[1]).toMatchObject({
      eventId: 12,
      rebound: true,
      reboundOf: "shot-on-goal",
      reboundGap: 2,
      rush: false,
    });
  });

  it("doesn't flag the other team's quick reply as a rebound", () => {
    expect(shots[2]).toMatchObject({ eventId: 13, rebound: false, reboundOf: null, reboundGap: null });
  });

  it("skips the shootout", () => {
    expect(shots.map((s) => s.eventId)).toEqual([11, 12, 13]);
  });
});
