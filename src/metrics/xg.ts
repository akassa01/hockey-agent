import type { Shot } from "../nhl/shots.ts";
import { predict } from "./logistic.ts";

/** Shot types with their own coefficient. Wrist shots, and anything rare or unknown, are the baseline. */
const SHOT_TYPES = ["snap", "slap", "backhand", "tip-in", "deflected", "wrap-around"] as const;

export const FEATURE_NAMES = [
  "intercept",
  "distance_10ft",
  "distance_10ft_sq",
  "log_distance",
  "angle_10deg",
  "angle_10deg_sq",
  ...SHOT_TYPES.map((t) => `type_${t}`),
  "rebound",
  "rush",
  "power_play",
  "short_handed",
  "empty_net",
] as const;

export interface XgModel {
  version: number;
  features: readonly string[];
  coefficients: readonly number[];
}

/**
 * Whether the model scores this shot. It scores unblocked attempts with coordinates.
 * Blocked shots get no value, because their coordinates mark the block, not the shot.
 */
export function isScorable(shot: Shot): boolean {
  return shot.result !== "blocked-shot" && shot.distance !== null && shot.angle !== null;
}

export function shotFeatures(shot: Shot): number[] {
  const d = (shot.distance ?? 0) / 10;
  const a = (shot.angle ?? 0) / 10;
  const skaters = shot.strength?.match(/^(\d)v(\d)$/);
  const own = skaters ? Number(skaters[1]) : 5;
  const opp = skaters ? Number(skaters[2]) : 5;
  return [
    1,
    d,
    d * d,
    Math.log((shot.distance ?? 0) + 1),
    a,
    a * a,
    ...SHOT_TYPES.map((t) => (shot.shotType === t ? 1 : 0)),
    shot.rebound ? 1 : 0,
    shot.rush ? 1 : 0,
    own > opp ? 1 : 0,
    own < opp ? 1 : 0,
    shot.emptyNet ? 1 : 0,
  ];
}

/** Probability that a shot becomes a goal, or null for shots the model doesn't score. */
export function expectedGoal(model: XgModel, shot: Shot): number | null {
  if (!isScorable(shot)) return null;
  if (model.features.length !== FEATURE_NAMES.length) {
    throw new Error("xG model features don't match the code. Retrain the model.");
  }
  return predict(model.coefficients, shotFeatures(shot));
}
