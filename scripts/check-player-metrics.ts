// Checks shift-based player metrics against the NHL's own game logs, game by game.
// It compares all-situations time on ice, shots on goal, and plus-minus.
// Usage: pnpm exec tsx scripts/check-player-metrics.ts <season> <player ID>...
// Example: pnpm exec tsx scripts/check-player-metrics.ts 20252026 8479318 8478402
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { playerGameTotals } from "../src/metrics/playerMetrics.ts";
import { teamSkaters } from "../src/metrics/shotMetrics.ts";
import { scoreShots } from "../src/metrics/xg.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { onIceAt, parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import { FINAL_STATES } from "../src/nhl/types.ts";

const [season, ...ids] = process.argv.slice(2);
if (!season || !/^\d{8}$/.test(season) || ids.length === 0) {
  console.error("Usage: check-player-metrics.ts <season> <player ID>...");
  process.exit(1);
}

const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

function clockSeconds(clock: string): number {
  const [min = 0, sec = 0] = clock.split(":").map(Number);
  return min * 60 + sec;
}

for (const id of ids.map(Number)) {
  const { gameLog } = await client.playerGameLog(id, season);
  let games = 0;
  let missingShifts = 0;
  let toiOff = 0;
  let toiWorst = 0;
  let shotsOff = 0;
  let plusMinusOff = 0;
  for (const g of gameLog) {
    const game = await client.playByPlay(g.gameId);
    if (!FINAL_STATES.has(game.gameState)) continue;
    const shifts = parseShifts(await client.shiftCharts(g.gameId, true));
    if (shifts.length === 0) {
      missingShifts++;
      continue;
    }
    const shots = scoreShots(extractShots(game));
    const line = playerGameTotals(game, shots, shifts, "all").find((p) => p.playerId === id);
    games++;

    const toiDiff = Math.abs((line?.toiSeconds ?? 0) - clockSeconds(g.toi));
    toiOff += toiDiff;
    toiWorst = Math.max(toiWorst, toiDiff);
    if ((line?.individual.isf ?? 0) !== g.shots) shotsOff++;

    // Plus-minus counts goals at even strength or shorthanded, and goals with either goalie
    // pulled. It skips power-play goals and penalty shots (1v0).
    let plusMinus = 0;
    const own = shifts.filter((s) => s.playerId === id);
    for (const shot of shots) {
      if (shot.result !== "goal") continue;
      if (!own.some((s) => onIceAt(s, shot.gameSeconds))) continue;
      const skaters = teamSkaters(shot, shot.team);
      if (!skaters || skaters[1] === 0) continue;
      // A sixth skater means the scoring team pulled its goalie, which isn't a power play.
      const scoring = skaters[0] === 6 ? 5 : skaters[0];
      if (scoring > skaters[1]) continue;
      plusMinus += shot.team === g.teamAbbrev ? 1 : -1;
    }
    if (plusMinus !== g.plusMinus) plusMinusOff++;
  }
  console.log(
    `${id}: ${games} games (${missingShifts} without shifts). ` +
      `TOI off by ${(toiOff / Math.max(games, 1)).toFixed(1)} s a game on average, ${toiWorst} s at worst. ` +
      `Shots differ in ${shotsOff} games. Plus-minus differs in ${plusMinusOff} games.`,
  );
}
cache.close();
