// Partial shapes of the unofficial NHL API at api-web.nhle.com/v1.
// Only the fields this project reads are typed.

export type GameState = "FUT" | "PRE" | "LIVE" | "CRIT" | "OFF" | "FINAL" | string;

export interface Localized {
  default: string;
}

export interface TeamRef {
  id: number;
  abbrev: string;
  score?: number;
}

export interface ScoreboardGame {
  id: number;
  gameDate: string;
  gameState: GameState;
  startTimeUTC: string;
  awayTeam: TeamRef;
  homeTeam: TeamRef;
}

export interface Scoreboard {
  games: ScoreboardGame[];
}

export interface Play {
  eventId: number;
  periodDescriptor: { number: number; periodType: string };
  timeInPeriod: string;
  situationCode?: string;
  homeTeamDefendingSide?: "left" | "right";
  typeDescKey: string;
  details?: {
    xCoord?: number;
    yCoord?: number;
    zoneCode?: string;
    shotType?: string;
    eventOwnerTeamId?: number;
    shootingPlayerId?: number;
    scoringPlayerId?: number;
    goalieInNetId?: number;
  };
}

export interface RosterSpot {
  teamId: number;
  playerId: number;
  firstName: Localized;
  lastName: Localized;
  positionCode: string;
}

export interface PlayByPlay {
  id: number;
  gameDate: string;
  gameState: GameState;
  awayTeam: TeamRef;
  homeTeam: TeamRef;
  plays: Play[];
  rosterSpots: RosterSpot[];
}

export interface StandingsRow {
  teamAbbrev: Localized;
  teamName: Localized;
  conferenceName: string;
  divisionName: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
  otLosses: number;
  points: number;
  goalFor: number;
  goalAgainst: number;
}

export interface Standings {
  standings: StandingsRow[];
}

export interface ClubScheduleGame {
  id: number;
  gameDate: string;
  /** 1 = preseason, 2 = regular season, 3 = playoffs. */
  gameType: number;
  gameState: GameState;
  awayTeam: TeamRef;
  homeTeam: TeamRef;
}

export interface ClubSchedule {
  games: ClubScheduleGame[];
}

export const FINAL_STATES: ReadonlySet<GameState> = new Set(["OFF", "FINAL"]);
