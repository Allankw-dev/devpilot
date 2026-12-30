import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

import { BriefStory, stepAt } from "@/components/landing/brief-story";
import { HeroScene } from "@/components/landing/hero-scene";
import { SmoothScroll } from "@/components/landing/smooth-scroll";

const lenis = vi.fn();
vi.mock("lenis", () => ({
  default: class {
    constructor() {
      lenis();
    }
    destroy() {}
  },
}));

let motionAllowed: boolean;
beforeEach(() => {
  lenis.mockReset();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? motionAllowed : !motionAllowed,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});

const story = () => document.querySelector<HTMLElement>(".story")!;

it("the page the server sends holds the whole story, so nothing depends on scripts", () => {
  const html = renderToString(<BriefStory />);
  for (const text of ["A pull request changes a few files", "what relies on them", "a reading order, with reasons", "Read first"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toContain("data-step");
});

it("starts at the first step when motion is allowed", () => {
  motionAllowed = true;
  render(<BriefStory />);
  expect(story().dataset.step).toBe("1");
});

it("shows the finished picture when motion is turned off", () => {
  motionAllowed = false;
  render(<BriefStory />);
  expect(story().dataset.step).toBeUndefined();
});

it("plays the three steps in order", () => {
  expect([0, 0.27, 0.28, 0.61, 0.62, 1].map(stepAt)).toEqual([1, 1, 2, 2, 3, 3]);
});

it.each([[true, 1], [false, 0]])("smooths scrolling only when motion is allowed (%s)", async (allowed, times) => {
  motionAllowed = allowed;
  render(<SmoothScroll />);
  await new Promise((done) => setTimeout(done, 30));
  expect(lenis).toHaveBeenCalledTimes(times);
});

it("the layered illustration is one picture to a screen reader", () => {
  motionAllowed = true;
  render(<HeroScene />);
  expect(screen.getAllByRole("img")).toHaveLength(1);
});
