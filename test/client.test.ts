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

describe("NhlClient retries", () => {
  type Step = Response | Error;
  function scripted(steps: Step[], maxRetries?: number) {
    const cache = new HttpCache(":memory:");
    const waits: number[] = [];
    let calls = 0;
    const client = new NhlClient({
      cache,
      maxRetries,
      sleep: async (ms) => {
        waits.push(ms);
      },
      fetch: async () => {
        const step = steps[Math.min(calls++, steps.length - 1)]!;
        if (step instanceof Error) throw step;
        return step.clone();
      },
    });
    return { cache, client, waits, calls: () => calls };
  }
  const ok = () => new Response(JSON.stringify({ id: 1, gameState: "OFF", plays: [] }));

  it("waits for Retry-After on a 429, then succeeds", async () => {
    const ctx = scripted([new Response("", { status: 429, headers: { "retry-after": "7" } }), ok()]);
    cache = ctx.cache;
    await expect(ctx.client.playByPlay(1)).resolves.toMatchObject({ id: 1 });
    expect(ctx.waits).toEqual([7_000]);
  });

  it("backs off exponentially after network errors and 5xx responses", async () => {
    const ctx = scripted([new TypeError("fetch failed"), new Response("", { status: 503 }), ok()]);
    cache = ctx.cache;
    await ctx.client.playByPlay(1);
    expect(ctx.waits).toEqual([1_000, 2_000]);
  });

  it("gives up after the retry limit", async () => {
    const ctx = scripted([new Response("", { status: 429 })], 2);
    cache = ctx.cache;
    await expect(ctx.client.playByPlay(1)).rejects.toThrow("NHL API returned 429");
    expect(ctx.calls()).toBe(3);
  });

  it("does not retry a 404", async () => {
    const ctx = scripted([new Response("", { status: 404 })]);
    cache = ctx.cache;
    await expect(ctx.client.playByPlay(1)).rejects.toThrow("NHL API returned 404");
    expect(ctx.calls()).toBe(1);
  });
});
