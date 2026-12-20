import type { HttpCache } from "../db/cache.ts";
import {
  FINAL_STATES,
  type PlayByPlay,
  type Scoreboard,
  type Standings,
} from "./types.ts";

const BASE_URL = "https://api-web.nhle.com/v1";
const MINUTE = 60_000;

/** How long a cached response stays fresh. `null` keeps it forever. */
type TtlPolicy<T> = (body: T) => number | null;

export interface NhlClientOptions {
  cache: HttpCache;
  fetch?: (url: string) => Promise<Response>;
  now?: () => number;
}

/** Reads the NHL API and caches responses, so finished games are fetched once. */
export class NhlClient {
  private readonly cache: HttpCache;
  private readonly fetchFn: (url: string) => Promise<Response>;
  private readonly now: () => number;

  constructor(options: NhlClientOptions) {
    this.cache = options.cache;
    this.fetchFn = options.fetch ?? ((url) => fetch(url));
    this.now = options.now ?? Date.now;
  }

  /** Games on one date. A date with every game final never changes again. */
  scoreboard(date: string): Promise<Scoreboard> {
    return this.getJson<Scoreboard>(`/score/${date}`, (body) =>
      body.games.length > 0 && body.games.every((g) => FINAL_STATES.has(g.gameState))
        ? null
        : 5 * MINUTE,
    );
  }

  /** Every event in one game, with rink coordinates for shots. */
  playByPlay(gameId: number): Promise<PlayByPlay> {
    return this.getJson<PlayByPlay>(`/gamecenter/${gameId}/play-by-play`, (body) =>
      FINAL_STATES.has(body.gameState) ? null : MINUTE / 2,
    );
  }

  /** League standings as of a date, or today when `date` is omitted. */
  standings(date?: string): Promise<Standings> {
    return this.getJson<Standings>(`/standings/${date ?? "now"}`, () => 60 * MINUTE);
  }

  private async getJson<T>(path: string, ttlFor: TtlPolicy<T>): Promise<T> {
    const url = `${BASE_URL}${path}`;
    const cached = this.cache.get(url);
    if (cached) {
      const body = JSON.parse(cached.body) as T;
      const ttl = ttlFor(body);
      if (ttl === null || this.now() - cached.fetchedAt < ttl) return body;
    }

    const response = await this.fetchFn(url);
    if (!response.ok) {
      throw new Error(`NHL API returned ${response.status} for ${path}`);
    }
    const text = await response.text();
    this.cache.set(url, text, this.now());
    return JSON.parse(text) as T;
  }
}
