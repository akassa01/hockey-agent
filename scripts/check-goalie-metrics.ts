// Checks goalie metrics against the NHL's goalie game logs, game by game, and optionally
// compares season GSAx with MoneyPuck's goalie summary.
// It compares shots against, goals against, and time on ice in all situations.
// For MoneyPuck, download goalies.csv for the season from https://moneypuck.com/data.htm.
// Usage: pnpm exec tsx scripts/check-goalie-metrics.ts <season> [--moneypuck goalies.csv] <player ID>...
// Example: pnpm exec tsx scripts/check-goalie-metrics.ts 20252026 --moneypuck data/goalies_2025.csv 8478048
import { readFileSync } from "node:fs";
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { addGoalieTotals, type GoalieTotals, goalieGameTotals } from "../src/metrics/goalieMetrics.ts";
import type { StrengthFilter } from "../src/metrics/shotMetrics.ts";
import { scoreShots } from "../src/metrics/xg.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import { FINAL_STATES } from "../src/nhl/types.ts";

const args = process.argv.slice(2);
const season = args.shift();
let moneyPuckPath: string | undefined;
const mpFlag = args.indexOf("--moneypuck");
if (mpFlag >= 0) [, moneyPuckPath] = args.splice(mpFlag, 2);
if (!season || !/^\d{8}$/.test(season) || args.length === 0) {
  console.error("Usage: check-goalie-metrics.ts <season> [--moneypuck goalies.csv] <player ID>...");
  process.exit(1);
}

/** MoneyPuck GSAx (xGoals − goals) by player ID and situation ("all", "5on5"). */
function loadMoneyPuck(path: string): Map<string, { gsax: number; goals: number; xGoals: number }> {
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  const header = lines[0]!.split(",");
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`MoneyPuck file has no ${name} column`);
    return i;
  };
  const c = { id: col("playerId"), situation: col("situation"), xg: col("xGoals"), goals: col("goals") };
  const rows = new Map<string, { gsax: number; goals: number; xGoals: number }>();
  for (const line of lines.slice(1)) {
    const f = line.split(",");
    const xGoals = Number(f[c.xg]);
    const goals = Number(f[c.goals]);
    rows.set(`${f[c.id]}:${f[c.situation]}`, { gsax: xGoals - goals, goals, xGoals });
  }
  return rows;
}

const moneyPuck = moneyPuckPath ? loadMoneyPuck(moneyPuckPath) : undefined;
const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

function clockSeconds(clock: string): number {
  const [min = 0, sec = 0] = clock.split(":").map(Number);
  return min * 60 + sec;
}

const fmt = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(1);

for (const id of args.map(Number)) {
  const { gameLog } = await client.goalieGameLog(id, season);
  let games = 0;
  let missingShifts = 0;
  let shotsOff = 0;
  let goalsOff = 0;
  let toiOff = 0;
  let toiWorst = 0;
  let nhlShots = 0;
  let nhlGoals = 0;
  const totals: Partial<Record<StrengthFilter, GoalieTotals>> = {};
  let ours = { shots: 0, goals: 0 };
  for (const g of gameLog) {
    const game = await client.playByPlay(g.gameId);
    if (!FINAL_STATES.has(game.gameState)) continue;
    const shifts = parseShifts(await client.shiftCharts(g.gameId, true));
    if (shifts.length === 0) {
      missingShifts++;
      continue;
    }
    games++;
    const shots = scoreShots(extractShots(game));
    for (const filter of ["all", "5v5"] as const) {
      const line = goalieGameTotals(game, shots, shifts, filter).find((p) => p.playerId === id);
      if (!line) continue;
      totals[filter] = totals[filter] ? addGoalieTotals(totals[filter], line) : line;
      if (filter !== "all") continue;
      ours = { shots: ours.shots + line.shotsAgainst, goals: ours.goals + line.goalsAgainst };
      if (line.shotsAgainst !== g.shotsAgainst) shotsOff++;
      if (line.goalsAgainst !== g.goalsAgainst) goalsOff++;
      const diff = Math.abs(line.toiSeconds - clockSeconds(g.toi));
      toiOff += diff;
      toiWorst = Math.max(toiWorst, diff);
    }
    nhlShots += g.shotsAgainst;
    nhlGoals += g.goalsAgainst;
  }
  const all = totals.all;
  const five = totals["5v5"];
  console.log(
    `${id} ${all?.name ?? ""}: ${games} games (${missingShifts} without shifts). ` +
      `Shots against ${ours.shots} vs NHL ${nhlShots}, differ in ${shotsOff} games. ` +
      `Goals against ${ours.goals} vs NHL ${nhlGoals}, differ in ${goalsOff} games. ` +
      `TOI off by ${(toiOff / Math.max(games, 1)).toFixed(1)} s a game on average, ${toiWorst} s at worst.`,
  );
  if (all && five) {
    const line = (label: string, t: GoalieTotals, mpKey: string) => {
      const gsax = t.xga - t.goalsAgainst;
      const mp = moneyPuck?.get(`${id}:${mpKey}`);
      const mpText = mp
        ? ` MoneyPuck: xGA ${mp.xGoals.toFixed(1)}, GA ${mp.goals}, GSAx ${fmt(mp.gsax)}.`
        : "";
      return `  ${label}: xGA ${t.xga.toFixed(1)}, GA ${t.goalsAgainst}, GSAx ${fmt(gsax)}.${mpText}`;
    };
    console.log(line("all", all, "all"));
    console.log(line("5v5", five, "5on5"));
  }
}
cache.close();
