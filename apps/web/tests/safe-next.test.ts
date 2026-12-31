import { describe, expect, it } from "vitest";

import { safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it.each(["/dashboard", "/invite", "/code-reviews/pr-1?tab=impact#finding-2", "/github/callback?code=a%2Fb&state=x"])("keeps %s", (path) =>
    expect(safeNext(path)).toBe(path),
  );

  it.each([null, undefined, "", "dashboard", "https://evil.example", "javascript:alert(1)", "//evil.example", "/\\evil.example"])(
    "goes to the dashboard for %s",
    (value) => expect(safeNext(value)).toBe("/dashboard"),
  );

  // Each of these is "//evil.example" to a browser.
  it.each(["/\t/evil.example", "/\n/evil.example", "/\r\\evil.example", "/.//evil.example", "/a/..//evil.example"])("sees through %j", (value) =>
    expect(safeNext(value)).toBe("/dashboard"),
  );
});
