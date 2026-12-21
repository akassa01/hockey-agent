import type { PlayByPlay, ShiftChart, ShiftChartRow } from "../src/nhl/types.ts";

/** A finished game: one 5v5 away shot on goal and one home power-play goal. */
export const game: PlayByPlay = {
  id: 1,
  gameDate: "2026-12-18",
  gameState: "OFF",
  awayTeam: { id: 16, abbrev: "CHI" },
  homeTeam: { id: 9, abbrev: "OTT" },
  rosterSpots: [
    { teamId: 16, playerId: 100, firstName: { default: "Away" }, lastName: { default: "Shooter" }, positionCode: "C" },
    { teamId: 16, playerId: 101, firstName: { default: "Away" }, lastName: { default: "Changer" }, positionCode: "D" },
    { teamId: 9, playerId: 200, firstName: { default: "Home" }, lastName: { default: "Scorer" }, positionCode: "L" },
    { teamId: 16, playerId: 301, firstName: { default: "Away" }, lastName: { default: "Goalie" }, positionCode: "G" },
    { teamId: 9, playerId: 300, firstName: { default: "Home" }, lastName: { default: "Goalie" }, positionCode: "G" },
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
      details: { xCoord: -75, yCoord: 4, shotType: "snap", eventOwnerTeamId: 9, scoringPlayerId: 200, goalieInNetId: 301 },
    },
  ],
};

function shiftRow(playerId: number, team: string, period: number, start: string, end: string): ShiftChartRow {
  return { playerId, teamAbbrev: team, period, startTime: start, endTime: end, typeCode: 517 };
}

/**
 * Shifts for `game`. Player 100 comes off at 01:15, the moment of the away shot, and player
 * 101 comes on then. Player 200 is on for the away shot and the home power-play goal.
 */
export const shiftChart: ShiftChart = {
  data: [
    shiftRow(100, "CHI", 1, "00:00", "01:15"),
    shiftRow(101, "CHI", 1, "01:15", "02:00"),
    shiftRow(200, "OTT", 1, "00:00", "02:00"),
    shiftRow(200, "OTT", 2, "09:00", "10:00"),
    shiftRow(301, "CHI", 1, "00:00", "20:00"),
    shiftRow(301, "CHI", 2, "00:00", "20:00"),
    shiftRow(300, "OTT", 1, "00:00", "20:00"),
    shiftRow(300, "OTT", 2, "00:00", "20:00"),
    // A goal marker, which carries no shift.
    { ...shiftRow(200, "OTT", 2, "10:00", "10:00"), typeCode: 505 },
  ],
};
