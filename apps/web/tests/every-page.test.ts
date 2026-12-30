import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { invitationsApi, membersApi, orgApi, teamsApi } from "@/lib/api";

let rows: Record<string, string>[];
let asked: URL[];

beforeEach(() => {
  asked = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const target = new URL(url);
      asked.push(target);
      const [limit, offset] = ["limit", "offset"].map((name) => Number(target.searchParams.get(name)));
      return Response.json(rows.slice(offset, offset + limit));
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const make = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, user_id: `r${i}` }));

describe("lists that are shown whole", () => {
  it("asks once when everything fits on one page", async () => {
    rows = make(99);
    expect(await orgApi.repos("token", "org")).toHaveLength(99);
    expect(asked.map((u) => u.search)).toEqual(["?limit=100&offset=0"]);
  });

  it("asks for the next page until one isn't full, and keeps the order", async () => {
    rows = make(250);
    const repos = await orgApi.repos("token", "org");
    expect(repos.map((r) => r.id)).toEqual(rows.map((r) => r.id));
    expect(asked.map((u) => u.searchParams.get("offset"))).toEqual(["0", "100", "200"]);
  });

  it("shows a row once when the list moved between two pages", async () => {
    rows = make(150);
    const all = rows;
    vi.mocked(fetch).mockImplementationOnce(async () => Response.json(all.slice(0, 100)));
    vi.mocked(fetch).mockImplementationOnce(async () => Response.json(all.slice(98, 150)));
    const repos = await orgApi.repos("token", "org");
    expect(repos.map((r) => r.id)).toEqual(all.map((r) => r.id));
  });

  it("stops with an older API that ignores pages and always sends everything", async () => {
    rows = make(150);
    vi.mocked(fetch).mockImplementation(async (url) => {
      asked.push(new URL(String(url)));
      if (asked.length > 5) throw new Error("asked for ever");
      return Response.json(rows);
    });
    expect(await orgApi.repos("token", "org")).toHaveLength(150);
    expect(asked).toHaveLength(2);
  });

  it("fails as a whole when a page fails, instead of showing part of the list", async () => {
    rows = make(150);
    vi.mocked(fetch).mockImplementationOnce(async () => Response.json(rows.slice(0, 100)));
    vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ detail: "Not a member" }, { status: 404 }));
    await expect(orgApi.repos("token", "org")).rejects.toThrow("Not a member");
  });

  it.each([
    ["members", () => membersApi.list("token", "org")],
    ["invitations", () => invitationsApi.list("token", "org")],
    ["teams", () => teamsApi.list("token", "org")],
    ["team members", () => teamsApi.members("token", "org", "team")],
  ])("does the same for %s", async (_name, list) => {
    rows = make(101);
    expect(await list()).toHaveLength(101);
    expect(asked).toHaveLength(2);
  });
});
