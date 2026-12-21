import type { Play, PlayByPlay } from "./types.ts";

export type ShotResult = "goal" | "shot-on-goal" | "missed-shot" | "blocked-shot";

const SHOT_TYPES: ReadonlySet<string> = new Set<ShotResult>([
  "goal",
  "shot-on-goal",
  "missed-shot",
  "blocked-shot",
]);

/** The net sits at x = 89 after coordinates are normalized. */
export const NET_X = 89;
/** The offensive blue line sits at x = 25 after coordinates are normalized. */
const BLUE_LINE_X = 25;
const REBOUND_WINDOW_S = 3;
const RUSH_WINDOW_S = 4;

export interface Shot {
  eventId: number;
  period: number;
  timeInPeriod: string;
  /** Seconds since the start of the game. */
  gameSeconds: number;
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
  /** Feet from the net. Blocked shots mark where the block happened. */
  distance: number | null;
  /** Degrees off the center line. Over 90 means behind the net. */
  angle: number | null;
  /** The same team took a shot attempt in the previous 3 seconds. */
  rebound: boolean;
  /** For a rebound, the result of the attempt it followed. Otherwise null. */
  reboundOf: ShotResult | null;
  /** For a rebound, whole seconds since the attempt it followed. Otherwise null. */
  reboundGap: number | null;
  /** The previous event, within 4 seconds, happened outside the offensive zone. */
  rush: boolean;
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

/** Distance in feet and angle in degrees from the net, for normalized coordinates. */
export function shotGeometry(x: number, y: number): { distance: number; angle: number } {
  const dx = NET_X - x;
  return {
    distance: Math.hypot(dx, y),
    angle: (Math.atan2(Math.abs(y), dx) * 180) / Math.PI,
  };
}

function gameSeconds(play: Play): number {
  const [min = 0, sec = 0] = play.timeInPeriod.split(":").map(Number);
  return (play.periodDescriptor.number - 1) * 1200 + min * 60 + sec;
}

/** Pulls every shot attempt out of a game as compact, analysis-ready rows. Skips shootouts. */
export function extractShots(game: PlayByPlay): Shot[] {
  const names = new Map(
    game.rosterSpots.map((p) => [p.playerId, `${p.firstName.default} ${p.lastName.default}`]),
  );
  const teamAbbrev = new Map([
    [game.homeTeam.id, game.homeTeam.abbrev],
    [game.awayTeam.id, game.awayTeam.abbrev],
  ]);

  const shots: Shot[] = [];
  let previous: Play | undefined;
  let lastShot: { teamId: number | undefined; seconds: number; result: ShotResult } | undefined;

  for (const play of game.plays) {
    if (play.periodDescriptor.periodType === "SO") break;
    const seconds = gameSeconds(play);

    if (SHOT_TYPES.has(play.typeDescKey)) {
      const d = play.details ?? {};
      const teamId = d.eventOwnerTeamId;
      const shooterIsHome = teamId === game.homeTeam.id;
      const side = play.homeTeamDefendingSide;
      const shooterId = d.shootingPlayerId ?? d.scoringPlayerId ?? null;
      const situation = play.situationCode
        ? decodeSituation(play.situationCode, shooterIsHome)
        : null;
      const coords =
        d.xCoord !== undefined && d.yCoord !== undefined && side
          ? normalizeCoords(d.xCoord, d.yCoord, shooterIsHome, side)
          : null;
      const geometry = coords ? shotGeometry(coords.x, coords.y) : null;

      const result = play.typeDescKey as ShotResult;
      const reboundGap =
        lastShot !== undefined &&
        lastShot.teamId === teamId &&
        seconds - lastShot.seconds <= REBOUND_WINDOW_S
          ? seconds - lastShot.seconds
          : null;

      const prevDetails = previous?.details;
      const prevCoords =
        prevDetails?.xCoord !== undefined && prevDetails.yCoord !== undefined && side
          ? normalizeCoords(prevDetails.xCoord, prevDetails.yCoord, shooterIsHome, side)
          : null;

      shots.push({
        eventId: play.eventId,
        period: play.periodDescriptor.number,
        timeInPeriod: play.timeInPeriod,
        gameSeconds: seconds,
        team: (teamId !== undefined && teamAbbrev.get(teamId)) || "UNK",
        result,
        shotType: d.shotType ?? null,
        shooterId,
        shooter: shooterId !== null ? (names.get(shooterId) ?? null) : null,
        goalieId: d.goalieInNetId ?? null,
        strength: situation?.strength ?? null,
        emptyNet: situation?.emptyNet ?? false,
        x: coords?.x ?? null,
        y: coords?.y ?? null,
        distance: geometry ? round1(geometry.distance) : null,
        angle: geometry ? round1(geometry.angle) : null,
        rebound: reboundGap !== null,
        reboundOf: reboundGap !== null ? lastShot!.result : null,
        reboundGap,
        rush:
          previous !== undefined &&
          !SHOT_TYPES.has(previous.typeDescKey) &&
          seconds - gameSeconds(previous) <= RUSH_WINDOW_S &&
          prevCoords !== null &&
          prevCoords.x < BLUE_LINE_X,
      });
      lastShot = { teamId, seconds, result };
    }
    previous = play;
  }
  return shots;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
