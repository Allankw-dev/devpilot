import { describe, expect, it } from "vitest";

import { byAge, isTitle, questionsAbout, turnsOf } from "@/lib/conversations";
import { answer, conversation, question } from "./helpers";

describe("turnsOf", () => {
  it("pairs each question with the answer that follows it", () => {
    const messages = [question("A?", "q1"), answer({ id: "a1" }), question("B?", "q2"), answer({ id: "a2" })];
    expect(turnsOf(messages).map((t) => [t.question?.id, t.answer?.id])).toEqual([["q1", "a1"], ["q2", "a2"]]);
  });

  it("loses nothing when a question or an answer stands alone", () => {
    const messages = [answer({ id: "a0" }), question("A?", "q1"), question("B?", "q2"), answer({ id: "a2" }), answer({ id: "a3" })];
    expect(turnsOf(messages).map((t) => [t.question?.id, t.answer?.id])).toEqual([[undefined, "a0"], ["q1", undefined], ["q2", "a2"], [undefined, "a3"]]);
    expect(turnsOf([])).toEqual([]);
  });
});

describe("isTitle", () => {
  it("compares as the server does, with spaces and line breaks made one space", () => {
    expect(isTitle("Where is login?", " Where  is\nlogin? ")).toBe(true);
    expect(isTitle("Where is lo…", "Where is login?")).toBe(false);
  });
});

describe("byAge", () => {
  it("groups by the day last used, in the order they came", () => {
    const now = new Date(2026, 11, 31, 9);
    const at = (id: string, day: number, hour = 12) => conversation({ id, updated_at: new Date(2026, 11, day, hour).toISOString() });
    const groups = byAge([at("a", 31, 8), at("b", 31, 1), at("c", 30, 23), at("d", 25), at("e", 24), at("f", 1)], now);
    expect(groups.map((g) => [g.label, g.conversations.map((c) => c.id)])).toEqual([
      ["Today", ["a", "b"]],
      ["Yesterday", ["c"]],
      ["Last 7 days", ["d"]],
      ["Older", ["e", "f"]],
    ]);
  });
});

describe("questionsAbout", () => {
  it("asks about the few files most others import, and never about one that a single file uses", () => {
    const hotspots = [9, 5, 4, 3].map((imported_by, i) => ({ path: `app/f${i}.py`, imported_by }));
    const questions = questionsAbout({ hotspots });
    expect(questions).toHaveLength(3);
    expect(questions[0]).toBe("What does app/f0.py do, and why do 9 files rely on it?");
    expect(questionsAbout({ hotspots: [{ path: "a.py", imported_by: 1 }] })).toEqual([]);
    expect(questionsAbout(undefined)).toEqual([]);
  });
});
