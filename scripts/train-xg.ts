// Trains the expected goals model from cached play-by-play.
// Run scripts/download-seasons.ts for both seasons first.
// Usage: pnpm exec tsx scripts/train-xg.ts <train season> <test season>
import { writeFileSync } from "node:fs";
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { auc, fitLogistic, logLoss, predict } from "../src/metrics/logistic.ts";
import {
  FEATURE_NAMES,
  isScorable,
  shotFeatures,
  usesLogisticModel,
  type XgModel,
} from "../src/metrics/xg.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { extractShots, type Shot } from "../src/nhl/shots.ts";

const [trainSeason, testSeason] = process.argv.slice(2);
if (!trainSeason || !testSeason) {
  console.error("Usage: train-xg.ts <train season> <test season>");
  process.exit(1);
}

const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

async function seasonShots(season: string): Promise<Shot[]> {
  const shots: Shot[] = [];
  let games = 0;
  for (let n = 1; n <= 1312; n++) {
    const gameId = Number(`${season.slice(0, 4)}02${String(n).padStart(4, "0")}`);
    try {
      const game = await client.playByPlay(gameId);
      if (game.gameState !== "OFF" && game.gameState !== "FINAL") continue;
      shots.push(...extractShots(game).filter(isScorable));
      games++;
    } catch {
      // Missing games were reported by the download script.
    }
  }
  console.log(`${season}: ${games} games, ${shots.length} unblocked shots`);
  return shots;
}

const isGoal = (s: Shot) => (s.result === "goal" ? 1 : 0);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

function matrix(shots: Shot[]) {
  const fitted = shots.filter(usesLogisticModel);
  return { X: fitted.map(shotFeatures), y: fitted.map(isGoal) };
}

function emptyNetRate(shots: Shot[]): number {
  const en = shots.filter((s) => s.emptyNet);
  return sum(en.map(isGoal)) / en.length;
}

/** Expected and actual goals for each tenth of the shots, sorted by predicted probability. */
function calibration(p: number[], y: number[], bins = 10) {
  const order = p.map((pi, i) => [pi, y[i]!] as const).sort((a, b) => a[0] - b[0]);
  const size = Math.ceil(order.length / bins);
  return Array.from({ length: bins }, (_, b) => {
    const slice = order.slice(b * size, (b + 1) * size);
    return {
      bin: b + 1,
      shots: slice.length,
      expected: round(sum(slice.map(([pi]) => pi)), 1),
      actual: sum(slice.map(([, yi]) => yi)),
    };
  });
}

const trainShots = await seasonShots(trainSeason);
const testShots = await seasonShots(testSeason);
const train = matrix(trainShots);
const test = matrix(testShots);

// Holdout evaluation: fit on one season, score the next.
const holdout = fitLogistic(train.X, train.y);
const p = test.X.map((row) => predict(holdout, row));
const trainEmptyNetRate = emptyNetRate(trainShots);
const testEmptyNet = testShots.filter((s) => s.emptyNet);
const evaluation = {
  trainSeason,
  testSeason,
  testShots: test.y.length,
  testGoals: sum(test.y),
  testExpectedGoals: round(sum(p), 1),
  logLoss: round(logLoss(p, test.y), 4),
  baselineLogLoss: round(logLoss(test.y.map(() => sum(train.y) / train.y.length), test.y), 4),
  auc: round(auc(p, test.y), 4),
  emptyNetShots: testEmptyNet.length,
  emptyNetGoals: sum(testEmptyNet.map(isGoal)),
  emptyNetExpectedGoals: round(testEmptyNet.length * trainEmptyNetRate, 1),
  calibration: calibration(p, test.y),
};
console.log(JSON.stringify({ ...evaluation, calibration: undefined }, null, 2));
console.table(evaluation.calibration);

// The shipped model uses both seasons.
const coefficients = fitLogistic([...train.X, ...test.X], [...train.y, ...test.y]);
const model: XgModel & { trainedOn: string[]; evaluation: typeof evaluation } = {
  version: 2,
  trainedOn: [trainSeason, testSeason],
  features: FEATURE_NAMES,
  coefficients: coefficients.map((c) => round(c, 6)),
  emptyNetRate: round(emptyNetRate([...trainShots, ...testShots]), 4),
  evaluation,
};
writeFileSync("src/metrics/xg-model.json", `${JSON.stringify(model, null, 2)}\n`);
console.log(FEATURE_NAMES.map((f, i) => `${f}=${model.coefficients[i]}`).join("\n"));
console.log("Wrote src/metrics/xg-model.json");
cache.close();
