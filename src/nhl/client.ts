import type { HttpCache } from "../db/cache.ts";
import {
  type ClubSchedule,
  FINAL_STATES,
  type GoalieGameLog,
  type PlayByPlay,
  type PlayerGameLog,
  type PlayerSearchResult,
  type Scoreboard,
  type ShiftChart,
  type Standings,
} from "./types.ts";

const BASE_URL = "https://api-web.nhle.com/v1";
const STATS_URL = "https://api.nhle.com/stats/rest/en";
const SEARCH_URL = "https://search.d3.nhle.com/api/v1";
const MINUTE = 60_000;

/** How long a cached response stays fresh. `null` keeps it forever. */
type TtlPolicy<T> = (body: T) => number | null;

export interface NhlClientOptions {
  cache: HttpCache;
  fetch?: (url: string) => Promise<Response>;
  now?: () => number;
  /** Minimum gap between network requests, to stay polite to the API. Cache hits skip it. */
  minIntervalMs?: number;
  /** Retries after a 429, a 5xx, or a network error before giving up. */
  maxRetries?: number;
  /** Waits between retries. Tests replace it to skip real delays. */
  sleep?: (ms: number) => Promise<void>;
}

const RETRY_BASE_MS = 1_000;
const RETRY_CAP_MS = 60_000;

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Honors a Retry-After header in seconds, else doubles from one second, capped at a minute. */
function retryDelayMs(attempt: number, response?: Response): number {
  const header = Number(response?.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.min(header * 1_000, RETRY_CAP_MS);
  return Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_CAP_MS);
}

/** Reads the NHL API and caches responses, so finished games are fetched once. */
export class NhlClient {
  private readonly cache: HttpCache;
  private readonly fetchFn: (url: string) => Promise<Response>;
  private readonly now: () => number;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private nextSlot: Promise<void> = Promise.resolve();

  constructor(options: NhlClientOptions) {
    this.cache = options.cache;
    this.fetchFn = options.fetch ?? ((url) => fetch(url));
    this.now = options.now ?? Date.now;
    this.minIntervalMs = options.minIntervalMs ?? (options.fetch ? 0 : 200);
    this.maxRetries = options.maxRetries ?? 5;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** A team's games in one season, such as "20252026". Includes preseason and playoffs. */
  clubSchedule(team: string, season: string): Promise<ClubSchedule> {
    return this.getJson<ClubSchedule>(`${BASE_URL}/club-schedule-season/${team}/${season}`, (body) =>
      body.games.length > 0 && body.games.every((g) => FINAL_STATES.has(g.gameState))
        ? null
        : 60 * MINUTE,
    );
  }

  /** Games on one date. A date with every game final never changes again. */
  scoreboard(date: string): Promise<Scoreboard> {
    return this.getJson<Scoreboard>(`${BASE_URL}/score/${date}`, (body) =>
      body.games.length > 0 && body.games.every((g) => FINAL_STATES.has(g.gameState))
        ? null
        : 5 * MINUTE,
    );
  }

  /** Every event in one game, with rink coordinates for shots. */
  playByPlay(gameId: number): Promise<PlayByPlay> {
    return this.getJson<PlayByPlay>(`${BASE_URL}/gamecenter/${gameId}/play-by-play`, (body) =>
      FINAL_STATES.has(body.gameState) ? null : MINUTE / 2,
    );
  }

  /** League standings as of a date, or today when `date` is omitted. */
  standings(date?: string): Promise<Standings> {
    return this.getJson<Standings>(`${BASE_URL}/standings/${date ?? "now"}`, () => 60 * MINUTE);
  }

  /**
   * Every shift each player took in one game. Pass `final` when the game is over: a final
   * game's shifts are kept forever once they arrive. The NHL sometimes posts them late.
   */
  shiftCharts(gameId: number, final: boolean): Promise<ShiftChart> {
    const url = `${STATS_URL}/shiftcharts?cayenneExp=gameId=${gameId}`;
    return this.getJson<ShiftChart>(url, (body) =>
      final && body.data.length > 0 ? null : MINUTE,
    );
  }

  /** One player's games in one regular season, such as "20252026", with box-score stats. */
  playerGameLog(playerId: number, season: string): Promise<PlayerGameLog> {
    return this.getJson<PlayerGameLog>(
      `${BASE_URL}/player/${playerId}/game-log/${season}/2`,
      () => 60 * MINUTE,
    );
  }

  /** One goalie's games in one regular season, with shots and goals against. */
  goalieGameLog(playerId: number, season: string): Promise<GoalieGameLog> {
    return this.getJson<GoalieGameLog>(
      `${BASE_URL}/player/${playerId}/game-log/${season}/2`,
      () => 60 * MINUTE,
    );
  }

  /** Players whose name matches `query`, active or retired. */
  searchPlayers(query: string, limit: number): Promise<PlayerSearchResult[]> {
    const params = new URLSearchParams({ culture: "en-us", limit: String(limit), q: query });
    return this.getJson<PlayerSearchResult[]>(
      `${SEARCH_URL}/search/player?${params}`,
      () => 24 * 60 * MINUTE,
    );
  }

  private async getJson<T>(url: string, ttlFor: TtlPolicy<T>): Promise<T> {
    const cached = this.cache.get(url);
    if (cached) {
      const body = JSON.parse(cached.body) as T;
      const ttl = ttlFor(body);
      if (ttl === null || this.now() - cached.fetchedAt < ttl) return body;
    }

    const text = await this.fetchWithRetry(url);
    this.cache.set(url, text, this.now());
    return JSON.parse(text) as T;
  }

  /** Fetches one URL, retrying rate limits, server errors, and network errors with backoff. */
  private async fetchWithRetry(url: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      await this.waitForSlot();
      let response: Response;
      try {
        response = await this.fetchFn(url);
      } catch (error) {
        if (attempt >= this.maxRetries) throw error;
        await this.sleep(retryDelayMs(attempt));
        continue;
      }
      if (response.ok) return response.text();
      if (!isRetryableStatus(response.status) || attempt >= this.maxRetries) {
        throw new Error(`NHL API returned ${response.status} for ${url}`);
      }
      await this.sleep(retryDelayMs(attempt, response));
    }
  }

  /** Spaces out network requests, even when callers run them concurrently. */
  private waitForSlot(): Promise<void> {
    const slot = this.nextSlot;
    this.nextSlot = slot.then(() => new Promise((r) => setTimeout(r, this.minIntervalMs)));
    return slot;
  }
}
