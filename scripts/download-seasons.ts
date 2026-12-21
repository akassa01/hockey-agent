// Caches every regular-season play-by-play for the given seasons.
// Usage: pnpm exec tsx scripts/download-seasons.ts 20242025 20252026
import { defaultDbPath } from "../src/config.ts";
import { HttpCache } from "../src/db/cache.ts";
import { NhlClient } from "../src/nhl/client.ts";

const MAX_REGULAR_SEASON_GAMES = 1312;

const seasons = process.argv.slice(2);
if (seasons.length === 0 || seasons.some((s) => !/^\d{8}$/.test(s))) {
  console.error("Usage: download-seasons.ts <season>... (for example, 20242025)");
  process.exit(1);
}

const cache = new HttpCache(defaultDbPath());
const client = new NhlClient({ cache });

for (const season of seasons) {
  let fetched = 0;
  let missing = 0;
  for (let n = 1; n <= MAX_REGULAR_SEASON_GAMES; n++) {
    const gameId = Number(`${season.slice(0, 4)}02${String(n).padStart(4, "0")}`);
    try {
      await client.playByPlay(gameId);
      fetched++;
    } catch (error) {
      missing++;
      console.error(`${gameId}: ${(error as Error).message}`);
    }
    if (n % 100 === 0) console.log(`${season}: ${n}/${MAX_REGULAR_SEASON_GAMES}`);
  }
  console.log(`${season}: done, ${fetched} games, ${missing} missing`);
}
cache.close();
