import type { PlayByPlay } from "../src/nhl/types.ts";

/** A finished game: one 5v5 away shot on goal and one home power-play goal. */
export const game: PlayByPlay = {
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
