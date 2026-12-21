// Compares our xG with MoneyPuck's on the same regular-season shots.
// Download MoneyPuck's shot files (shots_YYYY.zip) from https://moneypuck.com/data.htm,
// unzip them into one folder, and run scripts/download-seasons.ts for the same seasons.
// Usage: pnpm exec tsx scripts/compare-moneypuck.ts <folder with shots_YYYY.csv> <start year>...
// Example: pnpm exec tsx scripts/compare-moneypuck.ts data/moneypuck 2024 2025
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { auc, logLoss } from "../src/metrics/logistic.ts";
import { expectedGoal, isScorable, type XgModel } from "../src/metrics/xg.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { extractShots, type Shot } from "../src/nhl/shots.ts";

const [dir, ...years] = process.argv.slice(2);
if (!dir || years.length === 0 || years.some((y) => !/^\d{4}$/.test(y))) {
  console.error("Usage: compare-moneypuck.ts <folder> <start year>... (for example, data/moneypuck 2024)");
  process.exit(1);
}

const model = JSON.parse(
  readFileSync(new URL("../src/metrics/xg-model.json", import.meta.url), "utf8"),
) as XgModel;
const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

const MONEYPUCK_EVENT = { goal: "GOAL", "shot-on-goal": "SHOT", "missed-shot": "MISS" } as const;

interface MoneyPuckShot {
  xg: number;
  goal: number;
}

/**
 * MoneyPuck's `id` column is its own event index, not the NHL event id.
 * Shots join on game, game second, shooting team, and event type instead.
 * Keys that match more than one shot are dropped.
 */
function joinKey(gameNumber: string, gameSeconds: number | string, team: string, event: string) {
  return `${gameNumber}:${gameSeconds}:${team}:${event}`;
}

function loadMoneyPuck(year: string): Map<string, MoneyPuckShot> {
  const lines = readFileSync(join(dir!, `shots_${year}.csv`), "utf8").trimEnd().split("\n");
  const header = lines[0]!.split(",");
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`MoneyPuck file has no ${name} column`);
    return i;
  };
  const c = {
    game: col("game_id"),
    time: col("time"),
    team: col("teamCode"),
    event: col("event"),
    playoff: col("isPlayoffGame"),
    xg: col("xGoal"),
    goal: col("goal"),
  };
  const shots = new Map<string, MoneyPuckShot>();
  const ambiguous = new Set<string>();
  for (const line of lines.slice(1)) {
    const f = line.split(",");
    if (f.length !== header.length || f[c.playoff] !== "0") continue;
    const key = joinKey(f[c.game]!, f[c.time]!, f[c.team]!, f[c.event]!);
    if (shots.has(key)) ambiguous.add(key);
    shots.set(key, { xg: Number(f[c.xg]), goal: Number(f[c.goal]) });
  }
  for (const key of ambiguous) shots.delete(key);
  return shots;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const fixed = (n: number, d = 1) => n.toFixed(d);

function pearson(a: number[], b: number[]): number {
  const ma = sum(a) / a.length;
  const mb = sum(b) / b.length;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i]! - ma) * (b[i]! - mb);
    aa += (a[i]! - ma) ** 2;
    bb += (b[i]! - mb) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** Groups that explain where the two models disagree. */
function categories(s: Shot): string[] {
  const d = s.distance!;
  const band = d < 10 ? "0-10" : d < 20 ? "10-20" : d < 35 ? "20-35" : d < 55 ? "35-55" : "55+";
  return [
    s.emptyNet ? "empty net" : "not empty net",
    s.reboundOf
      ? `rebound after ${s.reboundOf}, ${s.reboundGap! <= 1 ? "0-1s" : "2-3s"}`
      : "not a rebound",
    s.rush ? "rush" : "not a rush",
    `distance ${band} ft`,
    `type ${s.shotType}`,
    `strength ${s.strength}`,
  ];
}

interface Totals {
  shots: number;
  ours: number;
  moneyPuck: number;
  goals: number;
}

function add(map: Map<string, Totals>, key: string, ours: number, moneyPuck: number, goal: number) {
  const t = map.get(key) ?? { shots: 0, ours: 0, moneyPuck: 0, goals: 0 };
  t.shots++;
  t.ours += ours;
  t.moneyPuck += moneyPuck;
  t.goals += goal;
  map.set(key, t);
}

function printTable(title: string, rows: [string, Totals][]) {
  console.log(`\n${title.padEnd(36)} ${"shots".padStart(6)} ${"our xG".padStart(8)} ${"MP xG".padStart(8)} ${"goals".padStart(6)}`);
  for (const [k, t] of rows) {
    console.log(
      `${k.padEnd(36)} ${String(t.shots).padStart(6)} ${fixed(t.ours).padStart(8)} ${fixed(t.moneyPuck).padStart(8)} ${String(t.goals).padStart(6)}`,
    );
  }
}

for (const year of years) {
  const moneyPuck = loadMoneyPuck(year);
  const ours: number[] = [];
  const theirs: number[] = [];
  const goals: number[] = [];
  const teams = new Map<string, Totals>();
  const groups = new Map<string, Totals>();
  let unmatched = 0;
  let goalMismatches = 0;

  for (let n = 1; n <= 1312; n++) {
    const number = String(n).padStart(4, "0");
    let game;
    try {
      game = await client.playByPlay(Number(`${year}02${number}`));
    } catch {
      continue;
    }
    for (const s of extractShots(game)) {
      if (!isScorable(s) || s.result === "blocked-shot") continue;
      const mp = moneyPuck.get(joinKey(`2${number}`, s.gameSeconds, s.team, MONEYPUCK_EVENT[s.result]));
      if (!mp) {
        unmatched++;
        continue;
      }
      const goal = s.result === "goal" ? 1 : 0;
      if (goal !== mp.goal) goalMismatches++;
      const xg = expectedGoal(model, s)!;
      ours.push(xg);
      theirs.push(mp.xg);
      goals.push(goal);
      add(teams, s.team, xg, mp.xg, goal);
      for (const k of categories(s)) add(groups, k, xg, mp.xg, goal);
    }
  }

  const teamRows = [...teams].sort((a, b) => b[1].moneyPuck - a[1].moneyPuck);
  const diffs = teamRows.map(([, t]) => Math.abs(t.ours - t.moneyPuck));
  console.log(`\n=== ${year}-${String(Number(year) + 1).slice(2)} regular season ===`);
  console.log(`Matched ${ours.length} shots, ${unmatched} unmatched, ${goalMismatches} goal flags disagree.`);
  console.log(`Goals ${sum(goals)}, our xG ${fixed(sum(ours))}, MoneyPuck xG ${fixed(sum(theirs))}.`);
  console.log(`Log loss: ours ${fixed(logLoss(ours, goals), 4)}, MoneyPuck ${fixed(logLoss(theirs, goals), 4)}.`);
  console.log(`AUC: ours ${fixed(auc(ours, goals), 4)}, MoneyPuck ${fixed(auc(theirs, goals), 4)}.`);
  console.log(`Shot-level correlation ${fixed(pearson(ours, theirs), 3)}.`);
  console.log(
    `Team xGF correlation ${fixed(pearson(teamRows.map(([, t]) => t.ours), teamRows.map(([, t]) => t.moneyPuck)), 3)}, ` +
      `mean gap ${fixed(sum(diffs) / diffs.length)}, largest gap ${fixed(Math.max(...diffs))}.`,
  );
  printTable("Category", [...groups].filter(([, t]) => t.shots >= 300).sort((a, b) => a[0].localeCompare(b[0])));
  printTable("Team", teamRows);
}
cache.close();
