import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import RootLayout from "@/app/layout";
import { VisitCounter } from "@/components/visit-counter";
import { visitAddress, withoutDetails } from "@/lib/visit-address";

const analytics = vi.fn();
const speed = vi.fn();
vi.mock("@vercel/analytics/next", () => ({ Analytics: (props: unknown) => (analytics(props), null) }));
vi.mock("@vercel/speed-insights/next", () => ({ SpeedInsights: (props: unknown) => (speed(props), null) }));

const SITE = "https://devpilot.example";
const ID = "0b9f1c52-77aa-4c1e-9d59-0a1b2c3d4e5f";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("the address a visit is counted under", () => {
  it.each([
    ["/", "/"],
    ["/dashboard", "/dashboard"],
    ["/invite#the-secret-of-the-link", "/invite"],
    ["/auth/callback?code=one-time-code&next=/dashboard", "/auth/callback"],
    ["/login?next=%2Finvite&error=access_denied", "/login"],
    [`/repositories/${ID}?tab=files&path=src/pay.ts`, "/repositories/[id]"],
    [`/assistant?c=${ID}`, "/assistant"],
    ["/search?q=where+do+we+charge+cards", "/search"],
    ["/ada@example.com", "/[id]"],
  ])("turns %s into %s", (address, counted) => {
    expect(visitAddress(SITE + address)).toBe(SITE + counted);
  });

  it("sends nothing for an address it can't read", () => {
    expect(visitAddress("not an address")).toBeNull();
    expect(withoutDetails({ url: "" })).toBeNull();
  });

  it("keeps the rest of the report", () => {
    expect(withoutDetails({ type: "pageview", url: `${SITE}/invite#secret` })).toEqual({ type: "pageview", url: `${SITE}/invite` });
  });
});

describe("<VisitCounter>", () => {
  it("gives both counters the function that removes the details", () => {
    render(<VisitCounter />);
    expect(analytics).toHaveBeenCalledWith({ beforeSend: withoutDetails });
    expect(speed).toHaveBeenCalledWith({ beforeSend: withoutDetails, softNavs: false });
  });
});

describe("where visits are counted", () => {
  // The layout is a server component without hooks, so it can be called to see what it puts on the page.
  const page = () => JSON.stringify(RootLayout({ children: null }), (key, value: unknown) => (typeof value === "function" ? value.name : key === "_owner" ? undefined : value));

  it.each(["", "preview", "development"])("not when VERCEL_ENV is '%s': your own server, a preview, your computer", (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    expect(page()).not.toContain("VisitCounter");
  });

  it("on the live site at Vercel", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(page()).toContain("VisitCounter");
  });
});
