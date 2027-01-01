import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import type { Metadata } from "next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/system-status", () => ({ StatusBox: () => null }));

const ADDRESS = "https://devpilot.example";

/** Loads the site as it is built with this public address ("" = not set). */
async function site(address: string) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", address);
  const [layout, home, robots, sitemap, example] = await Promise.all([
    import("@/app/layout"),
    import("@/app/page"),
    import("@/app/robots"),
    import("@/app/sitemap"),
    import("@/app/example/page"),
  ]);
  return { layout: layout.metadata as Metadata, home: home.metadata as Metadata, Home: home.default, example: example.metadata as Metadata, Example: example.default, robots: robots.default(), sitemap: sitemap.default() };
}

// The first load compiles the page and everything it uses, which can take seconds on a busy computer.
beforeAll(async () => {
  await site("");
  vi.unstubAllEnvs();
}, 60_000);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a copy without a public address, such as someone's own server", () => {
  it("asks search engines to list nothing, and lets them read that request", async () => {
    const { layout, home, example, robots, sitemap } = await site("");
    expect(example.robots).toEqual({ index: false, follow: false });
    expect(example.alternates).toBeUndefined();
    expect(layout.robots).toEqual({ index: false, follow: false });
    expect(home.robots).toEqual({ index: false, follow: false });
    expect(home.alternates).toBeUndefined();
    expect(robots).toEqual({ rules: { userAgent: "*", allow: "/" } }); // a blocked page can't say noindex
    expect(sitemap).toEqual([]);
  });
});

describe("the public site", () => {
  it("lists the home page and the example, and nothing else", async () => {
    const { layout, home, example, robots, sitemap } = await site(ADDRESS);
    expect(home.robots).toEqual({ index: true, follow: true });
    expect(home.alternates?.canonical).toBe("/");
    expect(String(layout.metadataBase)).toBe(`${ADDRESS}/`);
    expect(layout.robots).toEqual({ index: false, follow: false });
    expect(example.robots).toEqual({ index: true, follow: true });
    expect(example.alternates?.canonical).toBe("/example");
    expect(sitemap).toEqual([{ url: `${ADDRESS}/` }, { url: `${ADDRESS}/example` }]);
    expect(robots.sitemap).toBe(`${ADDRESS}/sitemap.xml`);
  });

  it("has a title and a description that fit in a search result", async () => {
    const { home } = await site(ADDRESS);
    const title = (home.title as { absolute: string }).absolute;
    expect(title).toMatch(/^DevPilot AI: /);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(home.description!.length).toBeGreaterThan(70);
    expect(home.description!.length).toBeLessThanOrEqual(160);
    expect(home.openGraph).toMatchObject({ url: "/", description: home.description });
  });

  it("gives the example its own title and description, which fit too", async () => {
    const { home, example, Example } = await site(ADDRESS);
    const title = (example.title as { absolute: string }).absolute;
    expect(title).toContain("DevPilot AI");
    expect(title.length).toBeLessThanOrEqual(60);
    expect(example.description).not.toBe(home.description);
    expect(example.description!.length).toBeGreaterThan(70);
    expect(example.description!.length).toBeLessThanOrEqual(160);
    render(<Example />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it.each(["devpilot.example", "http://devpilot.example", "https://devpilot.example/app", "https://devpilot.example/?a=1"])(
    "stops the build when the address is written as %s",
    async (address) => {
      await expect(site(address)).rejects.toThrow(/NEXT_PUBLIC_SITE_URL must be/);
    },
  );
});

it("no page but the home page and the example opts in to search results", () => {
  const app = join(process.cwd(), "app");
  const pages = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /(page|layout)\.tsx$/.test(f));
  expect(pages.length).toBeGreaterThan(10);
  expect(pages.filter((f) => /robots/.test(readFileSync(join(app, f), "utf8"))).sort()).toEqual([join("example", "page.tsx"), "layout.tsx", "page.tsx"]);
});

describe("what the home page says", () => {
  beforeEach(async () => {
    vi.stubEnv("NEXT_PUBLIC_PRODUCT_NAME", "</script><b>Pilot");
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} }); // jsdom has none
    const { Home } = await site(ADDRESS);
    render(<Home />);
  });

  it("has one main heading", () => {
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("names the site for search engines, and a name can't break out of that script", () => {
    const script = document.querySelector('script[type="application/ld+json"]')!;
    expect(script.innerHTML).not.toContain("<");
    expect(JSON.parse(script.innerHTML)).toEqual({
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: "</script><b>Pilot",
      url: `${ADDRESS}/`,
    });
  });

  it("shows the measured review score, false alarms included", () => {
    const report = readFileSync(join(process.cwd(), "../../docs/REVIEW_SCORE.md"), "utf8");
    const bugs = /Known bugs caught \| \*\*(\d+ of \d+)\*\*/.exec(report)![1];
    const falseAlarms = /got a finding anyway \| \*\*(\d+ of \d+)\*\*/.exec(report)![1];
    const day = /Date: (?:\d{4}-\d{2}-\d{2} to )?(\d{4}-\d{2}-\d{2})/.exec(report)![1];
    const section = screen.getByRole("region", { name: "How good are the reviews?" });
    expect(section).toHaveTextContent(bugs);
    expect(section).toHaveTextContent(falseAlarms);
    expect(section.querySelector("time")).toHaveAttribute("datetime", day);
    // Measured on the examples it was improved with: saying so belongs to the figure.
    expect(section).toHaveTextContent("after seeing 5 false alarms on these same changes");
  });
});
