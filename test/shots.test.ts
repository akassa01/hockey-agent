import { describe, expect, it } from "vitest";
import { decodeSituation, extractShots, normalizeCoords } from "../src/nhl/shots.ts";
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
    });
  });

  it("uses the scorer for goals and decodes the power play", () => {
    expect(shots[1]).toMatchObject({ team: "OTT", shooter: "Home Scorer", strength: "5v4", x: 75, y: -4 });
  });
});
