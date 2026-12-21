import { describe, expect, it } from "vitest";
import { addPlayerTotals, per60, playerGameTotals } from "../src/metrics/playerMetrics.ts";
import type { ScoredShot } from "../src/metrics/shotMetrics.ts";
import { onIceAt, parseShifts } from "../src/nhl/shifts.ts";
import { extractShots } from "../src/nhl/shots.ts";
import { game, shiftChart } from "./fixtures.ts";

const shifts = parseShifts(shiftChart);
const shots: ScoredShot[] = extractShots(game).map((s) => ({ ...s, xg: s.result === "goal" ? 0.3 : 0.1 }));
const byId = (filter: Parameters<typeof playerGameTotals>[3]) =>
  new Map(playerGameTotals(game, shots, shifts, filter).map((p) => [p.playerId, p]));

describe("parseShifts", () => {
  it("puts shifts on the game clock and skips goal markers", () => {
    expect(shifts).toHaveLength(8);
    expect(shifts[3]).toEqual({ playerId: 200, team: "OTT", period: 2, start: 1740, end: 1800 });
  });

  it("merges a player's overlapping shifts", () => {
    const row = shiftChart.data[6]!;
    const merged = parseShifts({
      data: [row, { ...row, startTime: "00:00", endTime: "11:43" }, { ...row, startTime: "19:31", endTime: "19:51" }],
    });
    expect(merged).toEqual([{ playerId: 300, team: "OTT", period: 1, start: 0, end: 1200 }]);
  });

  it("counts a player coming off at an event as on the ice, and one coming on as off", () => {
    expect(onIceAt(shifts[0]!, 75)).toBe(true);
    expect(onIceAt(shifts[1]!, 75)).toBe(false);
  });
});

describe("playerGameTotals", () => {
  it("leaves goalies out", () => {
    expect([...byId("all").keys()].sort()).toEqual([100, 101, 200]);
  });

  it("counts time on ice from shifts", () => {
    const all = byId("all");
    expect(all.get(100)!.toiSeconds).toBe(75);
    expect(all.get(101)!.toiSeconds).toBe(45);
    expect(all.get(200)!.toiSeconds).toBe(180);
  });

  it("splits time on ice by the skaters on the ice", () => {
    // In period 2, only the home skater is on the ice, so the home team is on a power play.
    expect(byId("even").get(200)!.toiSeconds).toBe(120);
    expect(byId("pp").get(200)!.toiSeconds).toBe(60);
    expect(byId("pk").get(100)!.toiSeconds).toBe(0);
  });

  it("credits on-ice shots to the players on the ice, from each player's side", () => {
    const all = byId("all");
    expect(all.get(100)!.onIce).toMatchObject({ cf: 1, ca: 0, sf: 1, xgf: 0.1 });
    expect(all.get(101)!.onIce).toMatchObject({ cf: 0, ca: 0 });
    expect(all.get(200)!.onIce).toMatchObject({ cf: 1, ca: 1, gf: 1, xgf: 0.3, xga: 0.1 });
  });

  it("filters on-ice shots by game state", () => {
    expect(byId("pp").get(200)!.onIce).toMatchObject({ cf: 1, ca: 0, gf: 1 });
    expect(byId("5v5").get(200)!.onIce).toMatchObject({ cf: 0, ca: 1 });
  });

  it("totals each skater's own shots", () => {
    const all = byId("all");
    expect(all.get(100)!.individual).toEqual({ icf: 1, iff: 1, isf: 1, goals: 0, ixg: 0.1 });
    expect(all.get(200)!.individual).toMatchObject({ icf: 1, goals: 1, ixg: 0.3 });
  });
});

describe("addPlayerTotals and per60", () => {
  it("sums two games and rates counts per 60 minutes", () => {
    const one = byId("all").get(200)!;
    const two = addPlayerTotals(one, one);
    expect(two.toiSeconds).toBe(360);
    expect(two.onIce.cf).toBe(2);
    expect(per60(two.onIce.cf, two.toiSeconds)).toBe(20);
    expect(per60(1, 0)).toBeNull();
  });
});
