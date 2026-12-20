import type { Play, PlayByPlay } from "./types.ts";

export type ShotResult = "goal" | "shot-on-goal" | "missed-shot" | "blocked-shot";

const SHOT_TYPES: ReadonlySet<string> = new Set<ShotResult>([
  "goal",
  "shot-on-goal",
  "missed-shot",
  "blocked-shot",
]);

export interface Shot {
  eventId: number;
  period: number;
  timeInPeriod: string;
  team: string;
  result: ShotResult;
  shotType: string | null;
  shooterId: number | null;
  shooter: string | null;
  goalieId: number | null;
  /** Shooting team's skaters vs. the opponent's, such as "5v4". */
  strength: string | null;
  emptyNet: boolean;
  /** Coordinates with the shooting team always attacking toward +x (net at x = 89). */
  x: number | null;
  y: number | null;
}

export interface Strength {
  strength: string;
  emptyNet: boolean;
}

/**
 * Decodes the 4-digit situation code from the shooter's side.
 * Digits are: away goalie, away skaters, home skaters, home goalie.
 */
export function decodeSituation(code: string, shooterIsHome: boolean): Strength | null {
  if (!/^\d{4}$/.test(code)) return null;
  const [awayGoalie, awaySkaters, homeSkaters, homeGoalie] = [...code].map(Number);
  return shooterIsHome
    ? { strength: `${homeSkaters}v${awaySkaters}`, emptyNet: awayGoalie === 0 }
    : { strength: `${awaySkaters}v${homeSkaters}`, emptyNet: homeGoalie === 0 };
}

/**
 * Flips coordinates so the shooting team attacks toward +x.
 * The home team attacks right when it defends the left side.
 */
export function normalizeCoords(
  x: number,
  y: number,
  shooterIsHome: boolean,
  homeDefendingSide: "left" | "right",
): { x: number; y: number } {
  const homeAttacksRight = homeDefendingSide === "left";
  const attacksRight = shooterIsHome === homeAttacksRight;
  return attacksRight ? { x, y } : { x: -x, y: -y };
}

/** Pulls every shot attempt out of a game as compact, analysis-ready rows. */
export function extractShots(game: PlayByPlay): Shot[] {
  const names = new Map(
    game.rosterSpots.map((p) => [p.playerId, `${p.firstName.default} ${p.lastName.default}`]),
  );
  const teamAbbrev = new Map([
    [game.homeTeam.id, game.homeTeam.abbrev],
    [game.awayTeam.id, game.awayTeam.abbrev],
  ]);

  return game.plays.filter(isShot).map((play) => {
    const d = play.details ?? {};
    const teamId = d.eventOwnerTeamId;
    const shooterIsHome = teamId === game.homeTeam.id;
    const shooterId = d.shootingPlayerId ?? d.scoringPlayerId ?? null;
    const situation = play.situationCode
      ? decodeSituation(play.situationCode, shooterIsHome)
      : null;
    const coords =
      d.xCoord !== undefined && d.yCoord !== undefined && play.homeTeamDefendingSide
        ? normalizeCoords(d.xCoord, d.yCoord, shooterIsHome, play.homeTeamDefendingSide)
        : null;

    return {
      eventId: play.eventId,
      period: play.periodDescriptor.number,
      timeInPeriod: play.timeInPeriod,
      team: (teamId !== undefined && teamAbbrev.get(teamId)) || "UNK",
      result: play.typeDescKey as ShotResult,
      shotType: d.shotType ?? null,
      shooterId,
      shooter: shooterId !== null ? (names.get(shooterId) ?? null) : null,
      goalieId: d.goalieInNetId ?? null,
      strength: situation?.strength ?? null,
      emptyNet: situation?.emptyNet ?? false,
      x: coords?.x ?? null,
      y: coords?.y ?? null,
    };
  });
}

function isShot(play: Play): boolean {
  return SHOT_TYPES.has(play.typeDescKey);
}
