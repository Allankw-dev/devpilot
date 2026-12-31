import { describe, expect, it } from "vitest";

import { type ActivityDay, dayMarks, highlights, isQuiet, isWeekend, joinDays } from "@/lib/analytics";
import type { AiUsageDetail, Analytics } from "@/lib/api";

const quiet = (day: string, over: Partial<ActivityDay> = {}): ActivityDay => ({
  day, passed: 0, failed: 0, reviews: 0, ciAnalyses: 0, ai: { calls: 0, failed: 0, sent: 0, received: 0 }, ...over,
});
/** `count` days up to and including Thursday 31 December 2026. */
const upTo = (count: number) =>
  Array.from({ length: count }, (_, i) => quiet(new Date(Date.UTC(2026, 11, 31 - (count - 1 - i))).toISOString().slice(0, 10)));

const activity = {
  by_day: [
    { day: "2026-12-30", reviews_finished: 1, ci_analyses_finished: 2, runs_succeeded: 3, runs_failed: 4 },
    { day: "2026-12-31", reviews_finished: 0, ci_analyses_finished: 0, runs_succeeded: 0, runs_failed: 0 },
  ],
} as Analytics;

describe("joinDays", () => {
  it("puts both reports on the day they belong to, whatever their order", () => {
    const usage = { by_day: [{ day: "2026-12-31", operations: 2, provider_calls: 3, errors: 1, input_tokens: 10, output_tokens: 5 }] } as AiUsageDetail;
    expect(joinDays(activity, usage)).toEqual([
      { day: "2026-12-30", passed: 3, failed: 4, reviews: 1, ciAnalyses: 2, ai: { calls: 0, failed: 0, sent: 0, received: 0 } },
      { day: "2026-12-31", passed: 0, failed: 0, reviews: 0, ciAnalyses: 0, ai: { calls: 3, failed: 1, sent: 10, received: 5 } },
    ]);
  });

  it("says that the AI numbers are unknown instead of showing zeros", () => {
    expect(joinDays(activity, undefined).map((d) => d.ai)).toEqual([null, null]);
  });
});

describe("isQuiet", () => {
  it("is a day on which nothing at all happened", () => {
    expect(isQuiet(quiet("2026-12-31"))).toBe(true);
    expect(isQuiet(quiet("2026-12-31", { failed: 1 }))).toBe(false);
    expect(isQuiet(quiet("2026-12-31", { ai: { calls: 0, failed: 1, sent: 0, received: 0 } }))).toBe(false);
    expect(isQuiet(quiet("2026-12-31", { ai: null }))).toBe(true);
  });
});

describe("the days under the drawing", () => {
  it("knows weekends by the UTC day, in any time zone", () => {
    expect(["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"].map(isWeekend)).toEqual([false, true, true, false]);
  });

  it("names every day of a week", () => {
    expect(dayMarks(upTo(7)).map((m) => m.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it.each([14, 30, 90])("names a few Mondays of %i days, none cut off at an edge", (count) => {
    const days = upTo(count);
    const marks = dayMarks(days);
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.length).toBeLessThanOrEqual(5);
    for (const { index } of marks) {
      expect(new Date(days[index].day).getUTCDay()).toBe(1);
      expect(index / count).toBeGreaterThanOrEqual(0.05);
      expect(index / count).toBeLessThan(0.92);
    }
  });
});

describe("highlights", () => {
  it("finds the days that stand out, the latest one when they are level", () => {
    const days = [
      quiet("2026-12-29", { failed: 2, passed: 8, reviews: 5 }),
      quiet("2026-12-30", { failed: 2, passed: 0, ai: { calls: 1, failed: 0, sent: 900, received: 100 } }),
      quiet("2026-12-31", { ciAnalyses: 1 }),
    ];
    expect(highlights(days)).toEqual([
      { name: "Most failed CI runs", index: 1, fact: "2 of 2 runs" },
      { name: "Most AI work finished", index: 0, fact: "5 results" },
      { name: "Most tokens", index: 1, fact: "1K" },
    ]);
  });

  it("leaves out what never happened, and what isn't known", () => {
    expect(highlights([quiet("2026-12-31")])).toEqual([]);
    expect(highlights([quiet("2026-12-31", { passed: 3, reviews: 1, ai: null })])).toEqual([{ name: "Most AI work finished", index: 0, fact: "1 result" }]);
  });
});
