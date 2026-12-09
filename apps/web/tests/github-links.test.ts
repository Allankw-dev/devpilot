import { describe, expect, it } from "vitest";

import { lineLink } from "@/lib/github-links";

const repo = { html_url: "https://github.com/acme/web", default_branch: "main" };
const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("lineLink", () => {
  it("links to the commit the lines were indexed at, so they can't drift", () => {
    expect(lineLink(repo, "src/a.ts", 3, 9, SHA)).toBe(`https://github.com/acme/web/blob/${SHA}/src/a.ts#L3-L9`);
  });

  it("falls back to the default branch when the commit is unknown", () => {
    expect(lineLink(repo, "src/a.ts", 3, 9, null)).toBe("https://github.com/acme/web/blob/main/src/a.ts#L3-L9");
    expect(lineLink(repo, "src/a.ts", 3, 9)).toBe("https://github.com/acme/web/blob/main/src/a.ts#L3-L9");
  });

  it("needs only the commit when the branch is unknown", () => {
    expect(lineLink({ ...repo, default_branch: null }, "a.ts", 1, 1, SHA)).toContain(`/blob/${SHA}/a.ts`);
    expect(lineLink({ ...repo, default_branch: null }, "a.ts", 1, 1, null)).toBeNull();
    expect(lineLink(undefined, "a.ts", 1, 1, SHA)).toBeNull();
  });

  it("ignores anything that is not a full commit id", () => {
    expect(lineLink(repo, "a.ts", 1, 2, "../../evil")).toBe("https://github.com/acme/web/blob/main/a.ts#L1-L2");
  });

  it("encodes each part of the path but keeps the slashes", () => {
    expect(lineLink(repo, "docs/a b#c.md", 1, 2, SHA)).toBe(`https://github.com/acme/web/blob/${SHA}/docs/a%20b%23c.md#L1-L2`);
  });
});
