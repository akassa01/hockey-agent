// Checks line metrics against each player's own totals for a team's regular season.
// A player's time and on-ice shots summed over their lines can't exceed the player's own
// totals, and lines can't cover more than the team's time or shots. Prints the busiest lines
// and pairs so you can compare them with Natural Stat Trick by hand.
// Usage: pnpm exec tsx scripts/check-line-metrics.ts <team> <season> [strength]
// Example: pnpm exec tsx scripts/check-line-metrics.ts EDM 20252026 5v5
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { addTeamLines, emptyTeamLines, teamGameLines } from "../src/metrics/lineMetrics.ts";
import { playerGameTotals } from "../src/metrics/playerMetrics.ts";
import { STRENGTHS, type StrengthFilter, teamCounts } from "../src/metrics/shotMetrics.ts";
import { scoreShots } from "../src/metrics/xg.ts";
import { NhlClient } from "../src/nhl/client.ts";
import { parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import { FINAL_STATES } from "../src/nhl/types.ts";

const [team, season, strengthArg = "5v5"] = process.argv.slice(2);
const strength = strengthArg as StrengthFilter;
if (!team || !season || !/^\d{8}$/.test(season) || !STRENGTHS.includes(strength)) {
  console.error("Usage: check-line-metrics.ts <team> <season> [strength]");
  process.exit(1);
}

const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

const schedule = await client.clubSchedule(team, season);
const games = schedule.games.filter((g) => g.gameType === 2 && FINAL_STATES.has(g.gameState));
const names = new Map<number, string>();
let totals = emptyTeamLines();
let teamCf = 0;
let measured = 0;
let problems = 0;

for (const g of games) {
  const game = await client.playByPlay(g.id);
  const shifts = parseShifts(await client.shiftCharts(g.id, true));
  if (shifts.length === 0) continue;
  measured++;
  for (const p of game.rosterSpots) names.set(p.playerId, p.lastName.default);
  const shots = scoreShots(extractShots(game));
  const lines = teamGameLines(game, shots, shifts, team, strength);
  const players = new Map(
    playerGameTotals(game, shots, shifts, strength)
      .filter((p) => p.team === team)
      .map((p) => [p.playerId, p]),
  );
  const cf = teamCounts(shots, team, strength).cf;
  teamCf += cf;

  // Each player's lines of one kind never overlap, so their sums can't pass the player's totals.
  for (const unit of ["forwards", "defense"] as const) {
    const toi = new Map<number, number>();
    const onIceCf = new Map<number, number>();
    let unitCf = 0;
    for (const line of lines.lines.values()) {
      if (line.unit !== unit) continue;
      unitCf += line.onIce.cf;
      for (const id of line.playerIds) {
        toi.set(id, (toi.get(id) ?? 0) + line.toiSeconds);
        onIceCf.set(id, (onIceCf.get(id) ?? 0) + line.onIce.cf);
      }
    }
    for (const [id, seconds] of toi) {
      const player = players.get(id);
      if (!player || seconds > player.toiSeconds || onIceCf.get(id)! > player.onIce.cf) {
        problems++;
        console.log(`Game ${g.id}: ${names.get(id)} has more line time or shots than on-ice totals.`);
      }
    }
    if (unitCf > cf) {
      problems++;
      console.log(`Game ${g.id}: ${unit} lines have ${unitCf} attempts for, the team ${cf}.`);
    }
  }
  totals = addTeamLines(totals, lines);
}

const pct = (n: number) => ((100 * n) / Math.max(totals.teamToiSeconds, 1)).toFixed(1);
console.log(
  `${team} ${season} ${strength}: ${measured} of ${games.length} games measured, ${problems} problems. ` +
    `Team time ${(totals.teamToiSeconds / 60).toFixed(1)} min; lines cover ${pct(totals.coveredSeconds.forwards)}% ` +
    `and pairs ${pct(totals.coveredSeconds.defense)}%. Team attempts for: ${teamCf}.`,
);
for (const unit of ["forwards", "defense"] as const) {
  const top = [...totals.lines.values()]
    .filter((l) => l.unit === unit)
    .sort((a, b) => b.toiSeconds - a.toiSeconds)
    .slice(0, 4);
  for (const l of top) {
    const { cf, ca, gf, ga, xgf, xga } = l.onIce;
    console.log(
      `  ${l.playerIds.map((id) => names.get(id)).join("-")}: ${(l.toiSeconds / 60).toFixed(1)} min, ` +
        `CF ${cf} CA ${ca} GF ${gf} GA ${ga} xGF ${xgf.toFixed(2)} xGA ${xga.toFixed(2)}`,
    );
  }
}
cache.close();
