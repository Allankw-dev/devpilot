import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/auth/callback/route";

const exchange = vi.fn();
vi.mock("@/lib/supabase/env", () => ({ supabaseConfigured: true }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { exchangeCodeForSession: (code: string) => exchange(code) } }),
}));

beforeEach(() => exchange.mockReset().mockResolvedValue({ error: null }));

// Inside a container the web server knows itself by this address, whatever address the browser used.
const visit = async (query: string) => {
  const response = await GET(new NextRequest(`http://0.0.0.0:3000/auth/callback${query}`));
  return { status: response.status, to: response.headers.get("location") };
};

describe("coming back from signing in", () => {
  it("stays on the address the browser used", async () => {
    expect(await visit("?code=abc")).toEqual({ status: 307, to: "/dashboard" });
    expect(await visit("?code=abc&next=%2Finvite")).toEqual({ status: 307, to: "/invite" });
    expect(exchange).toHaveBeenCalledWith("abc");
  });

  it("goes back to the sign-in page, on the same address, when it didn't work", async () => {
    expect((await visit("")).to).toBe("/login?error=auth");
    exchange.mockResolvedValue({ error: new Error("expired") });
    expect((await visit("?code=abc")).to).toBe("/login?error=auth");
  });

  it.each(["https://evil.example", "//evil.example", "/\\evil.example", "\\\\evil.example", "/\t/evil.example"])(
    "never leaves the site for next=%s",
    async (next) => {
      const { to } = await visit(`?code=abc&next=${encodeURIComponent(next)}`);
      expect(new URL(to!, "https://devpilot.example").origin).toBe("https://devpilot.example");
    },
  );
});
