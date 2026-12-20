import { afterEach, describe, expect, it } from "vitest";
import { HttpCache } from "../src/db/cache.ts";
import { NhlClient } from "../src/nhl/client.ts";

function setup(body: unknown, status = 200) {
  const cache = new HttpCache(":memory:");
  const calls: string[] = [];
  let time = 0;
  const client = new NhlClient({
    cache,
    now: () => time,
    fetch: async (url) => {
      calls.push(url);
      return new Response(JSON.stringify(body), { status });
    },
  });
  return { cache, client, calls, advance: (ms: number) => (time += ms) };
}

let cache: HttpCache | undefined;
afterEach(() => cache?.close());

describe("NhlClient", () => {
  it("fetches a finished game once and serves it from the cache after", async () => {
    const ctx = setup({ id: 1, gameState: "OFF", plays: [] });
    cache = ctx.cache;
    await ctx.client.playByPlay(1);
    ctx.advance(365 * 24 * 60 * 60_000);
    await ctx.client.playByPlay(1);
    expect(ctx.calls).toEqual(["https://api-web.nhle.com/v1/gamecenter/1/play-by-play"]);
  });

  it("refetches a live game once its cache entry is stale", async () => {
    const ctx = setup({ id: 1, gameState: "LIVE", plays: [] });
    cache = ctx.cache;
    await ctx.client.playByPlay(1);
    ctx.advance(10_000);
    await ctx.client.playByPlay(1);
    expect(ctx.calls).toHaveLength(1);
    ctx.advance(30_000);
    await ctx.client.playByPlay(1);
    expect(ctx.calls).toHaveLength(2);
  });

  it("throws on an error status and caches nothing", async () => {
    const ctx = setup({}, 404);
    cache = ctx.cache;
    await expect(ctx.client.standings("2026-12-18")).rejects.toThrow("NHL API returned 404");
    expect(ctx.cache.get("https://api-web.nhle.com/v1/standings/2026-12-18")).toBeUndefined();
  });
});
