import type { HttpCache } from "../db/cache.ts";
import {
  type ClubSchedule,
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
  /** Minimum gap between network requests, to stay polite to the API. Cache hits skip it. */
  minIntervalMs?: number;
}

/** Reads the NHL API and caches responses, so finished games are fetched once. */
export class NhlClient {
  private readonly cache: HttpCache;
  private readonly fetchFn: (url: string) => Promise<Response>;
  private readonly now: () => number;
  private readonly minIntervalMs: number;
  private nextSlot: Promise<void> = Promise.resolve();

  constructor(options: NhlClientOptions) {
    this.cache = options.cache;
    this.fetchFn = options.fetch ?? ((url) => fetch(url));
    this.now = options.now ?? Date.now;
    this.minIntervalMs = options.minIntervalMs ?? (options.fetch ? 0 : 200);
  }

  /** A team's games in one season, such as "20252026". Includes preseason and playoffs. */
  clubSchedule(team: string, season: string): Promise<ClubSchedule> {
    return this.getJson<ClubSchedule>(`/club-schedule-season/${team}/${season}`, (body) =>
      body.games.length > 0 && body.games.every((g) => FINAL_STATES.has(g.gameState))
        ? null
        : 60 * MINUTE,
    );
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

    await this.waitForSlot();
    const response = await this.fetchFn(url);
    if (!response.ok) {
      throw new Error(`NHL API returned ${response.status} for ${path}`);
    }
    const text = await response.text();
    this.cache.set(url, text, this.now());
    return JSON.parse(text) as T;
  }

  /** Spaces out network requests, even when callers run them concurrently. */
  private waitForSlot(): Promise<void> {
    const slot = this.nextSlot;
    this.nextSlot = slot.then(() => new Promise((r) => setTimeout(r, this.minIntervalMs)));
    return slot;
  }
}
