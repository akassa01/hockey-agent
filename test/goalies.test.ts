import { describe, expect, it } from "vitest";
import {
  addGoalieTotals,
  dangerOf,
  goalieGameTotals,
  goalieRow,
  savePct,
} from "../src/metrics/goalieMetrics.ts";
import type { ScoredShot } from "../src/metrics/shotMetrics.ts";
import { parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import { game, shiftChart } from "./fixtures.ts";

const shifts = parseShifts(shiftChart);
// The away shot on goal faces home goalie 300. The home power-play goal beats away goalie 301.
const shots: ScoredShot[] = extractShots(game).map((s) => ({ ...s, xg: s.result === "goal" ? 0.3 : 0.1 }));
const byId = (filter: Parameters<typeof goalieGameTotals>[3], list = shots) =>
  new Map(goalieGameTotals(game, list, shifts, filter).map((g) => [g.playerId, g]));

/** An extra away shot at the home net, 5v5, based on the fixture's first shot. */
function awayShot(overrides: Partial<ScoredShot>): ScoredShot {
  return { ...shots[0]!, eventId: 99, ...overrides };
}

describe("dangerOf", () => {
  it("bins shots by xG at 0.08 and 0.20", () => {
    expect(dangerOf(0.079)).toBe("low");
    expect(dangerOf(0.08)).toBe("medium");
    expect(dangerOf(0.199)).toBe("medium");
    expect(dangerOf(0.2)).toBe("high");
  });
});

describe("goalieGameTotals", () => {
  it("credits each unblocked shot to the goalie in net", () => {
    const all = byId("all");
    expect(all.get(300)).toMatchObject({
      name: "Home Goalie",
      team: "OTT",
      shotsAgainst: 1,
      goalsAgainst: 0,
      unblockedAgainst: 1,
      xga: 0.1,
    });
    expect(all.get(301)).toMatchObject({ team: "CHI", shotsAgainst: 1, goalsAgainst: 1, xga: 0.3 });
  });

  it("counts time in net from shifts, split by game state", () => {
    expect(byId("all").get(300)!.toiSeconds).toBe(2400);
    // In period 2, the home team has the only skater on the ice for 60 seconds.
    expect(byId("even").get(300)!.toiSeconds).toBe(2340);
    expect(byId("pp").get(300)!.toiSeconds).toBe(60);
    expect(byId("pk").get(301)!.toiSeconds).toBe(60);
  });

  it("filters shots by game state from the goalie's side", () => {
    // The home power-play goal is a penalty kill for the away goalie.
    expect(byId("pk").get(301)).toMatchObject({ shotsAgainst: 1, goalsAgainst: 1 });
    expect(byId("5v5").get(301)).toMatchObject({ shotsAgainst: 0, goalsAgainst: 0 });
    expect(byId("5v5").get(300)).toMatchObject({ shotsAgainst: 1 });
  });

  it("leaves out empty-net and blocked shots, and counts misses only as unblocked", () => {
    const extra = [
      awayShot({ eventId: 90, result: "goal", goalieId: null, emptyNet: true, xg: 0.5 }),
      awayShot({ eventId: 91, result: "blocked-shot", xg: null }),
      awayShot({ eventId: 92, result: "missed-shot", xg: 0.05 }),
    ];
    const home = byId("all", [...shots, ...extra]).get(300)!;
    expect(home).toMatchObject({ shotsAgainst: 1, goalsAgainst: 0, unblockedAgainst: 2 });
    expect(home.xga).toBeCloseTo(0.15);
  });

  it("splits shots by danger and keeps unscored shots out of the bins", () => {
    const extra = [
      awayShot({ eventId: 93, result: "goal", xg: 0.25 }),
      awayShot({ eventId: 94, xg: 0.02 }),
      awayShot({ eventId: 95, xg: null }),
    ];
    const home = byId("all", [...shots, ...extra]).get(300)!;
    expect(home.shotsAgainst).toBe(4);
    expect(home.unscored).toBe(1);
    expect(home.danger.low).toEqual({ shots: 1, goals: 0, unblocked: 1, xga: 0.02 });
    expect(home.danger.medium).toEqual({ shots: 1, goals: 0, unblocked: 1, xga: 0.1 });
    expect(home.danger.high).toEqual({ shots: 1, goals: 1, unblocked: 1, xga: 0.25 });
  });
});

describe("goalieRow", () => {
  it("reports save percentage, GSAx, and GSAx per 60", () => {
    const away = goalieRow(byId("all").get(301)!);
    expect(away).toMatchObject({
      toiMinutes: 40,
      shotsAgainst: 1,
      goalsAgainst: 1,
      svPct: 0,
      xga: 0.3,
      gsax: -0.7,
      gsaxPer60: -1.05,
      danger: { high: { shots: 1, goals: 1, svPct: 0, xga: 0.3 }, low: { svPct: null } },
    });
  });

  it("sums a goalie across games", () => {
    const one = byId("all").get(300)!;
    const two = addGoalieTotals(one, one);
    expect(two).toMatchObject({ toiSeconds: 4800, shotsAgainst: 2, xga: 0.2 });
    expect(two.danger.medium.shots).toBe(2);
    expect(savePct(30, 3)).toBe(0.9);
    expect(savePct(0, 0)).toBeNull();
  });
});
