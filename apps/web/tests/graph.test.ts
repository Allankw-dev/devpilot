import { describe, expect, it } from "vitest";

import { cleanPath, dependenciesHref, impactSentence, indexNote, sourceLink } from "@/lib/graph";

describe("dependenciesHref", () => {
  it("links to the tab, and to a file with its path encoded", () => {
    expect(dependenciesHref("r1")).toBe("/repositories/r1?tab=dependencies");
    expect(dependenciesHref("r1", "web/a b/c&d.ts")).toBe("/repositories/r1?tab=dependencies&file=web%2Fa%20b%2Fc%26d.ts");
  });
});

describe("sourceLink", () => {
  const repo = { html_url: "https://github.com/acme/web" };
  it("points at the indexed commit, not the branch", () => {
    expect(sourceLink(repo, "abc123", "src/a b/x.ts", 7)).toBe("https://github.com/acme/web/blob/abc123/src/a%20b/x.ts#L7");
  });
  it("has no link when the commit is unknown", () => {
    expect(sourceLink(repo, null, "x.ts", 1)).toBeNull();
  });
});

describe("indexNote", () => {
  it("explains each state in which there is no graph yet", () => {
    expect(indexNote("none", 0)).toMatch(/not been indexed/);
    expect(indexNote("queued", 0)).toMatch(/in progress/);
    expect(indexNote("running", 5)).toMatch(/in progress/);
    expect(indexNote("ready", 0)).toMatch(/No Python, JavaScript or TypeScript/);
  });
  it("shows the graph for a finished index with readable files, even after a failed re-run", () => {
    expect(indexNote("ready", 3)).toBeNull();
    expect(indexNote("failed", 3)).toBeNull();
    expect(indexNote("cancelled", 3)).toBeNull();
  });
});

describe("impactSentence", () => {
  const impact = (direct: number, total: number) => ({ direct, total, files: [], truncated: false });
  it("says how far a change could reach", () => {
    expect(impactSentence(impact(0, 0))).toBe("No other indexed file imports this one.");
    expect(impactSentence(impact(1, 1))).toBe("1 file imports this one directly.");
    expect(impactSentence(impact(3, 3))).toBe("3 files import this one directly.");
    expect(impactSentence(impact(2, 7))).toBe("2 files import this one directly, and 5 files more through other files.");
    expect(impactSentence(impact(2, 3))).toBe("2 files import this one directly, and 1 file more through other files.");
  });
});

describe("cleanPath", () => {
  it("trims and drops a leading ./ or /", () => {
    expect(cleanPath("  ./apps/api/main.py ")).toBe("apps/api/main.py");
    expect(cleanPath("/apps/api/main.py")).toBe("apps/api/main.py");
    expect(cleanPath("   ")).toBe("");
  });
});
