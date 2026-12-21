import type { Shot } from "../nhl/shots.ts";
import { predict } from "./logistic.ts";
import trainedModel from "./xg-model.json" with { type: "json" };
import type { ScoredShot } from "./shotMetrics.ts";

/** Shot types with their own coefficient. Wrist shots, and anything rare or unknown, are the baseline. */
const SHOT_TYPES = ["snap", "slap", "backhand", "tip-in", "deflected", "wrap-around"] as const;

/** Knots, in feet, where the distance slope can change. */
const DISTANCE_KNOTS = [10, 20, 35, 55] as const;
/** Knots, in degrees, where the angle slope can change. */
const ANGLE_KNOTS = [30, 60] as const;

export const FEATURE_NAMES = [
  "intercept",
  "distance_10ft",
  ...DISTANCE_KNOTS.map((k) => `distance_past_${k}ft`),
  "angle_10deg",
  ...ANGLE_KNOTS.map((k) => `angle_past_${k}deg`),
  ...SHOT_TYPES.map((t) => `type_${t}`),
  "rebound_save_quick",
  "rebound_save",
  "rebound_miss",
  "rebound_block",
  "rush",
  "power_play",
  "short_handed",
] as const;

export interface XgModel {
  version: number;
  features: readonly string[];
  coefficients: readonly number[];
  /** Goal rate for unblocked shots at an empty net, which the logistic model leaves out. */
  emptyNetRate: number;
}

/**
 * Whether the model scores this shot. It scores unblocked attempts with coordinates.
 * Blocked shots get no value, because their coordinates mark the block, not the shot.
 */
export function isScorable(shot: Shot): boolean {
  return shot.result !== "blocked-shot" && shot.distance !== null && shot.angle !== null;
}

/** Whether the logistic model fits and scores this shot. Empty-net shots get a flat rate instead. */
export function usesLogisticModel(shot: Shot): boolean {
  return isScorable(shot) && !shot.emptyNet;
}

const hinge = (x: number, knot: number) => Math.max(0, x - knot) / 10;

export function shotFeatures(shot: Shot): number[] {
  const distance = shot.distance ?? 0;
  const angle = shot.angle ?? 0;
  const skaters = shot.strength?.match(/^(\d)v(\d)$/);
  const own = skaters ? Number(skaters[1]) : 5;
  const opp = skaters ? Number(skaters[2]) : 5;
  // A save followed within a second is usually a jab at a covered puck, which rarely scores.
  const afterSave = shot.reboundOf === "shot-on-goal";
  const quick = (shot.reboundGap ?? 0) <= 1;
  return [
    1,
    distance / 10,
    ...DISTANCE_KNOTS.map((k) => hinge(distance, k)),
    angle / 10,
    ...ANGLE_KNOTS.map((k) => hinge(angle, k)),
    ...SHOT_TYPES.map((t) => (shot.shotType === t ? 1 : 0)),
    afterSave && quick ? 1 : 0,
    afterSave && !quick ? 1 : 0,
    shot.reboundOf === "missed-shot" ? 1 : 0,
    shot.reboundOf === "blocked-shot" ? 1 : 0,
    shot.rush ? 1 : 0,
    own > opp ? 1 : 0,
    own < opp ? 1 : 0,
  ];
}

/** Probability that a shot becomes a goal, or null for shots the model doesn't score. */
export function expectedGoal(model: XgModel, shot: Shot): number | null {
  if (!isScorable(shot)) return null;
  if (model.features.join() !== FEATURE_NAMES.join()) {
    throw new Error("xG model features don't match the code. Retrain the model.");
  }
  if (shot.emptyNet) return model.emptyNetRate;
  return predict(model.coefficients, shotFeatures(shot));
}

/** The shipped model, trained by scripts/train-xg.ts. */
export const XG_MODEL: XgModel = trainedModel;

/** Adds an expected-goal value to each shot, rounded to 3 decimals. */
export function scoreShots(shots: Shot[], model: XgModel = XG_MODEL): ScoredShot[] {
  return shots.map((shot) => {
    const xg = expectedGoal(model, shot);
    return { ...shot, xg: xg === null ? null : Math.round(xg * 1000) / 1000 };
  });
}
