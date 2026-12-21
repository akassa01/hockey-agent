import { describe, expect, it } from "vitest";
import { auc, fitLogistic, logLoss, predict } from "../src/metrics/logistic.ts";
import {
  addCounts,
  matchesStrength,
  type ScoredShot,
  shares,
  shooterLines,
  teamCounts,
} from "../src/metrics/shotMetrics.ts";
import { expectedGoal, FEATURE_NAMES, shotFeatures, usesLogisticModel, type XgModel } from "../src/metrics/xg.ts";

function shot(overrides: Partial<ScoredShot>): ScoredShot {
  return {
    eventId: 0,
    period: 1,
    timeInPeriod: "00:00",
    gameSeconds: 0,
    team: "CHI",
    result: "shot-on-goal",
    shotType: "wrist",
    shooterId: 1,
    shooter: "A",
    goalieId: null,
    strength: "5v5",
    emptyNet: false,
    x: 70,
    y: 0,
    distance: 19,
    angle: 0,
    rebound: false,
    reboundOf: null,
    reboundGap: null,
    rush: false,
    xg: 0.1,
    ...overrides,
  };
}

const game: ScoredShot[] = [
  shot({ team: "CHI", result: "goal", xg: 0.3 }),
  shot({ team: "CHI", result: "missed-shot", xg: 0.05 }),
  shot({ team: "CHI", result: "blocked-shot", xg: null }),
  shot({ team: "OTT", result: "shot-on-goal", shooterId: 2, shooter: "B", xg: 0.1 }),
  shot({ team: "CHI", strength: "5v4", result: "shot-on-goal", xg: 0.2 }),
  shot({ team: "OTT", strength: "4v5", result: "blocked-shot", shooterId: 2, shooter: "B", xg: null }),
  shot({ team: "OTT", strength: "6v5", emptyNet: false, result: "missed-shot", shooterId: 2, shooter: "B", xg: 0.05 }),
];

describe("matchesStrength", () => {
  it("reads the opponent's power play as the named team's penalty kill", () => {
    const oppPp = shot({ team: "OTT", strength: "5v4" });
    expect(matchesStrength(oppPp, "CHI", "pk")).toBe(true);
    expect(matchesStrength(oppPp, "OTT", "pp")).toBe(true);
  });

  it("leaves empty-net shots out of 5v5", () => {
    expect(matchesStrength(shot({ emptyNet: true }), "CHI", "5v5")).toBe(false);
  });
});

describe("teamCounts", () => {
  it("counts Corsi, Fenwick, shots, goals, and xG at 5v5", () => {
    expect(teamCounts(game, "CHI", "5v5")).toEqual({
      cf: 3, ca: 1, ff: 2, fa: 1, sf: 1, sa: 1, gf: 1, ga: 0, xgf: 0.35, xga: 0.1,
    });
  });

  it("counts the power play from both sides", () => {
    expect(teamCounts(game, "CHI", "pp")).toMatchObject({ cf: 1, ca: 1 });
    expect(teamCounts(game, "OTT", "pk")).toMatchObject({ cf: 1, ca: 1 });
  });

  it("counts every attempt with no filter", () => {
    expect(teamCounts(game, "CHI", "all")).toMatchObject({ cf: 4, ca: 3 });
  });
});

describe("shares", () => {
  it("turns counts into percentages", () => {
    const s = shares(teamCounts(game, "CHI", "5v5"));
    expect(s).toEqual({ cfPct: 75, ffPct: 66.7, sfPct: 50, gfPct: 100, xgfPct: 77.8 });
  });

  it("returns null when nothing happened", () => {
    expect(shares(teamCounts([], "CHI", "5v5")).cfPct).toBeNull();
  });

  it("adds counts across games before taking shares", () => {
    const total = addCounts(teamCounts(game, "CHI", "5v5"), teamCounts(game, "OTT", "5v5"));
    expect(shares(total).cfPct).toBe(50);
  });
});

describe("shooterLines", () => {
  it("totals individual shooting and sorts by xG", () => {
    const [top, second] = shooterLines(game, "all");
    expect(top).toMatchObject({ playerId: 1, icf: 4, iff: 3, isf: 2, goals: 1, ixg: 0.55 });
    expect(second).toMatchObject({ playerId: 2, icf: 3, ixg: 0.15 });
  });

  it("filters by team", () => {
    expect(shooterLines(game, "all", "OTT").map((l) => l.playerId)).toEqual([2]);
  });
});

describe("logistic regression", () => {
  // Outcomes drawn from a known model: p = sigmoid(-1 + 2x).
  const X: number[][] = [];
  const y: number[] = [];
  let seed = 42;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = 0; i < 20000; i++) {
    const x = random() * 2 - 1;
    X.push([1, x]);
    y.push(random() < 1 / (1 + Math.exp(-(-1 + 2 * x))) ? 1 : 0);
  }
  const beta = fitLogistic(X, y, { l2: 0 });

  it("recovers the coefficients of a known model", () => {
    expect(beta[0]).toBeCloseTo(-1, 1);
    expect(beta[1]).toBeCloseTo(2, 1);
  });

  it("beats a constant prediction on log loss", () => {
    const p = X.map((row) => predict(beta, row));
    const rate = y.reduce((a, b) => a + b, 0) / y.length;
    expect(logLoss(p, y)).toBeLessThan(logLoss(y.map(() => rate), y));
  });
});

describe("auc", () => {
  it("is 1 for a perfect ranking and 0.5 for ties", () => {
    expect(auc([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1])).toBe(1);
    expect(auc([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1])).toBe(0.5);
  });
});

describe("expectedGoal", () => {
  const model: XgModel = {
    version: 2,
    features: FEATURE_NAMES,
    coefficients: FEATURE_NAMES.map(() => 0),
    emptyNetRate: 0.55,
  };

  it("gives empty-net shots the flat empty-net rate", () => {
    const s = shot({ emptyNet: true, strength: "5v6" });
    expect(usesLogisticModel(s)).toBe(false);
    expect(expectedGoal(model, s)).toBe(0.55);
  });

  it("scores other unblocked shots with the logistic model", () => {
    expect(expectedGoal(model, shot({}))).toBe(0.5);
  });

  it("gives blocked shots no value", () => {
    expect(expectedGoal(model, shot({ result: "blocked-shot" }))).toBeNull();
  });

  it("rejects a model trained on different features", () => {
    expect(() => expectedGoal({ ...model, features: ["intercept"] }, shot({}))).toThrow("Retrain");
  });

  it("splits rebounds by the attempt they follow and how fast", () => {
    const at = (name: string) => FEATURE_NAMES.indexOf(name as (typeof FEATURE_NAMES)[number]);
    const quick = shotFeatures(shot({ rebound: true, reboundOf: "shot-on-goal", reboundGap: 1 }));
    const slow = shotFeatures(shot({ rebound: true, reboundOf: "shot-on-goal", reboundGap: 2 }));
    const miss = shotFeatures(shot({ rebound: true, reboundOf: "missed-shot", reboundGap: 1 }));
    expect([quick[at("rebound_save_quick")], quick[at("rebound_save")]]).toEqual([1, 0]);
    expect([slow[at("rebound_save_quick")], slow[at("rebound_save")]]).toEqual([0, 1]);
    expect(miss[at("rebound_miss")]).toBe(1);
  });

  it("bends the distance slope past each knot", () => {
    const f = shotFeatures(shot({ distance: 40 }));
    expect(f.slice(1, 6)).toEqual([4, 3, 2, 0.5, 0]);
  });
});
