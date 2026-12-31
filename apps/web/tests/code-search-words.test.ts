import { describe, expect, it } from "vitest";

import { distances, linesOf, markWords, shortNames, wordsOf } from "@/lib/code-search";

const marked = (line: string, question: string) => markWords(line, wordsOf(question)).filter((p) => p.marked).map((p) => p.text);

describe("wordsOf", () => {
  it("keeps the words that say something and drops the rest, once each", () => {
    expect(wordsOf("Where is the login handled, and login checks?")).toEqual(["login", "handl", "check"]);
    expect(wordsOf("how do I do it?")).toEqual([]);
  });

  it("doesn't shorten a word until nothing is left of it", () => {
    expect(wordsOf("string class access speed")).toEqual(["string", "access", "speed"]);
  });
});

describe("markWords", () => {
  it("marks to the end of the word, whatever its case, but not the next part of a name", () => {
    expect(marked("def handle_login(Request): loginUser()", "login handled request")).toEqual(["handle", "login", "Request", "login"]);
  });

  it("never loses or changes a character", () => {
    for (const line of ["", "    ", "x = a*(b+c) # login?", "loginlogin login", "ß İstanbul login 認証"]) {
      expect(markWords(line, wordsOf("login a*(b 認証 istanbul")).map((p) => p.text).join("")).toBe(line);
    }
  });

  it("treats what someone typed as text, not as a pattern", () => {
    expect(marked("abc.def", "a.c (.* [z")).toEqual([]);
  });
});

describe("distances", () => {
  it("puts the best at the start and the rest by how far they are", () => {
    expect(distances([0.8, 0.7, 0.6]).map((d) => Math.round(d * 100))).toEqual([0, 50, 100]);
  });

  it("keeps results that are nearly alike close together", () => {
    const [, second] = distances([0.71, 0.7]);
    expect(second).toBeLessThan(0.2);
    expect(distances([0.5])).toEqual([0]);
    expect(distances([])).toEqual([]);
  });
});

describe("linesOf", () => {
  it("says how many lines are missing from a piece that was cut, and leaves out the one cut in half", () => {
    expect(linesOf({ content: "a\nb\nhal", start_line: 10, end_line: 19 })).toEqual({ lines: ["a", "b"], missing: 8 });
    expect(linesOf({ content: "a\nb", start_line: 1, end_line: 2 })).toEqual({ lines: ["a", "b"], missing: 0 });
  });
});

describe("shortNames", () => {
  it("names a few and counts the rest", () => {
    expect(shortNames("charge, refund, void")).toBe("charge, refund and 1 more");
    expect(shortNames("charge, refund")).toBe("charge, refund");
  });
});
