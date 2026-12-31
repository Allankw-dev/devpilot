import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Demo } from "@/components/landing/demo";
import { AskDemo } from "@/components/landing/demo-ask";
import { ImpactDemo } from "@/components/landing/demo-impact";
import { FollowChange } from "@/components/landing/follow-change";
import { DEPENDENTS } from "@/components/landing/hero-story";
import { describe as impactOf, FILES, reach } from "@/components/landing/impact-graph";
import { ScoreBoard } from "@/components/landing/score-board";
import { REVIEW_EXAMPLES } from "@/lib/review-examples";
import { reviewScore } from "@/lib/site";

let calm: boolean;
let see: (isIntersecting: boolean) => void;

beforeEach(() => {
  calm = false;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        see = (isIntersecting) => act(() => callback([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? !calm : calm,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("<Demo>", () => {
  const isWaiting = () => document.querySelector(".demo")!.hasAttribute("data-waiting");

  it("goes back to its beginning below the screen, and plays when seen", () => {
    render(<Demo>x</Demo>);
    expect(isWaiting()).toBe(false);
    see(false);
    expect(isWaiting()).toBe(true);
    see(true);
    expect(isWaiting()).toBe(false);
  });

  it("stays finished when motion is turned off", () => {
    calm = true;
    see = () => {
      throw new Error("watched although motion is off");
    };
    const watch = see;
    render(<Demo>x</Demo>);
    expect(see).toBe(watch);
    expect(isWaiting()).toBe(false);
  });
});

it("the page the server sends holds every demo, finished", () => {
  const html = renderToString(<FollowChange />);
  for (const text of ["Review pull requests", "The expiry check is the wrong way round", "[line withheld: looked like a credential]", "What happens when a session expires?"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("data-waiting");
});

describe("the Impact demo", () => {
  it("has the hero's files, and says the same about session.ts", () => {
    expect([...reach("session.ts").keys()].sort()).toEqual(DEPENDENTS.map((file) => file.name).sort());
    expect(impactOf("session.ts")).toBe("4 files depend on session.ts. No test reaches it.");
  });

  it.each([
    ["db.ts", "5 files depend on db.ts, 4 of them through another file. No test reaches it."],
    ["mail.ts", "1 file depends on mail.ts. A test reaches it."],
    ["admin.ts", "No file depends on admin.ts. No test reaches it."],
  ])("follows imports from %s", (file, says) => expect(impactOf(file)).toBe(says));

  it("imports only files that are drawn", () => {
    const names = FILES.map((file) => file.name);
    expect(FILES.flatMap((file) => file.imports).every((name) => names.includes(name))).toBe(true);
  });

  it("shows another file's reach when it is pressed", async () => {
    render(<ImpactDemo />);
    await userEvent.click(screen.getByRole("button", { name: "db.ts" }));
    expect(screen.getByRole("button", { name: "db.ts" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "session.ts" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(impactOf("db.ts"))).toBeInTheDocument();
  });
});

it("the Ask demo lights the source of the citation you press", async () => {
  render(<AskDemo />);
  const [first, second] = screen.getAllByRole("button");
  expect(first).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(second);
  expect([first, second].map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
});

describe("the review score", () => {
  const report = readFileSync(join(process.cwd(), "../../docs/REVIEW_SCORE.md"), "utf8");

  it("shows the examples exactly as they are in the report", () => {
    const plain = (text: string) => text.replace(/\\(.)/g, "$1").replaceAll("`", "").trim();
    const rows = [...report.matchAll(/^\| \[`([a-z0-9-]+)`\]\([^)]*\) \| (.*?) \| (\*\*false alarm\*\*|caught|no findings) \| (.*) \|\r?$/gm)].map(
      ([, id, about, result, finding]) => {
        const said = /^(.*) \((\w+)\)$/.exec(plain(finding));
        return {
          id,
          about: plain(about),
          result: result.replaceAll("*", ""),
          ...(said && result !== "no findings" && { finding: { title: said[1], severity: said[2] } }),
        };
      },
    );
    expect(rows).toHaveLength(30);
    expect(REVIEW_EXAMPLES).toEqual(rows);
  });

  it("adds up to the figures beside it", () => {
    const count = (result: string) => REVIEW_EXAMPLES.filter((example) => example.result === result).length;
    expect(reviewScore.bugsCaught).toBe(`${count("caught")} of ${count("caught")}`);
    expect(reviewScore.falseAlarms).toBe(`${count("false alarm")} of ${count("false alarm") + count("no findings")}`);
  });

  it("shows any example on the screen, with a link to its file", async () => {
    render(<ScoreBoard casesUrl="https://code.example/cases" />);
    const keys = screen.getAllByRole("radio");
    expect(keys).toHaveLength(30);
    const alarm = REVIEW_EXAMPLES.find((example) => example.result === "false alarm")!;
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(`False alarm: ${alarm.about}`) }));
    const display = document.querySelector<HTMLElement>("[aria-live]")!;
    expect(within(display).getByText("False alarm")).toBeInTheDocument();
    expect(display).toHaveTextContent(alarm.finding!.title);
    expect(within(display).getByRole("link")).toHaveAttribute("href", `https://code.example/cases/${alarm.id}.toml`);
  });

  it("says so when the review rightly found nothing", () => {
    render(<ScoreBoard casesUrl="x" />);
    const quiet = REVIEW_EXAMPLES.find((example) => example.result === "no findings")!;
    fireEvent.click(screen.getByRole("radio", { name: `No findings: ${quiet.about}` }));
    expect(screen.getByText("Nothing, which is right.")).toBeInTheDocument();
  });
});
