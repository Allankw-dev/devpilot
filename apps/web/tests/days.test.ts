import { describe, expect, it } from "vitest";

import { inDays } from "@/lib/days";

describe("inDays", () => {
  const at = (id: string, when: Date) => ({ id, when: when.toISOString() });
  const when = (thing: { when: string }) => thing.when;
  const now = new Date(2027, 0, 1, 0, 40); // local time, shortly after midnight

  it("groups by the reader's own days, and names the last two", () => {
    const days = inDays([at("a", new Date(2027, 0, 1, 0, 5)), at("b", new Date(2026, 11, 31, 23, 50)), at("c", new Date(2026, 11, 31, 8, 0)), at("d", new Date(2026, 11, 28))], when, now);
    expect(days.map((d) => d.items.map((e) => e.id))).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(days.map((d) => d.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    expect(days[2].label).toContain("2026"); // another year is said
  });

  it("leaves out the year when it is this one", () => {
    expect(inDays([at("a", new Date(2027, 0, 2))], when, new Date(2027, 5, 1))[0].label).not.toContain("2027");
  });

  it("is empty for no entries", () => expect(inDays([], when, now)).toEqual([]));
});
