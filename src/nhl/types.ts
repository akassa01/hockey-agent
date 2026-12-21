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

// Shift charts come from a second host, api.nhle.com/stats/rest/en.

/** 517 is a shift. 505 marks a goal and has no duration. */
export const SHIFT_TYPE_CODE = 517;

export interface ShiftChartRow {
  playerId: number;
  teamAbbrev: string;
  period: number;
  /** Elapsed time in the period, "mm:ss". */
  startTime: string;
  endTime: string;
  typeCode: number;
}

export interface ShiftChart {
  data: ShiftChartRow[];
}

export interface PlayerGameLogRow {
  gameId: number;
  teamAbbrev: string;
  gameDate: string;
  goals: number;
  assists: number;
  points: number;
  plusMinus: number;
  powerPlayGoals: number;
  shots: number;
  pim: number;
  /** Time on ice, "mm:ss". */
  toi: string;
}

export interface PlayerGameLog {
  gameLog: PlayerGameLogRow[];
}

/** A goalie's game-log row. The endpoint is the same as for skaters; the fields differ. */
export interface GoalieGameLogRow {
  gameId: number;
  teamAbbrev: string;
  gameDate: string;
  gamesStarted: number;
  /** "W", "L", or "O" (overtime or shootout loss). Missing when the goalie got no decision. */
  decision?: string;
  shotsAgainst: number;
  goalsAgainst: number;
  shutouts: number;
  /** Time on ice, "mm:ss". */
  toi: string;
}

export interface GoalieGameLog {
  gameLog: GoalieGameLogRow[];
}

// Player search comes from a third host, search.d3.nhle.com.

export interface PlayerSearchResult {
  playerId: string;
  name: string;
  positionCode: string;
  teamAbbrev: string | null;
  lastTeamAbbrev: string | null;
  lastSeasonId: string | null;
  sweaterNumber: number | null;
  active: boolean;
}

export const FINAL_STATES: ReadonlySet<GameState> = new Set(["OFF", "FINAL"]);
