import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HeroScene, worthLoading3d } from "@/components/landing/hero-scene";

const start = vi.fn();
vi.mock("@/components/landing/hero-3d", () => ({ startHero3d: (...a: unknown[]) => start(...a) }));

const scene = { play: vi.fn(), replay: vi.fn(), hold: vi.fn(), dispose: vi.fn() };
let comeIntoView: () => void;
let calm: boolean;

function device(over: Record<string, unknown>) {
  vi.stubGlobal("navigator", { userAgent: "test", hardwareConcurrency: 8, ...over });
}

beforeEach(() => {
  calm = false;
  device({});
  Object.values(scene).forEach((method) => method.mockReset());
  start.mockReset().mockResolvedValue(scene);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        comeIntoView = () => act(() => callback([{ isIntersecting: true }]));
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("no-preference") ? !calm : calm,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const isSolid = () => document.querySelector("[role=img]")!.hasAttribute("data-solid");
const settle = () => act(() => new Promise((done) => setTimeout(done, 500)));

describe("<HeroScene>", () => {
  it("shows the flat picture until the 3D scene is ready and in view, then plays it once", async () => {
    render(<HeroScene />);
    expect(document.querySelectorAll(".hero-scene-layers > svg")).toHaveLength(3);
    await waitFor(() => expect(scene.hold).toHaveBeenCalled());
    expect(isSolid()).toBe(false);
    expect(scene.play).not.toHaveBeenCalled();
    comeIntoView();
    expect(isSolid()).toBe(true);
    expect(scene.play).toHaveBeenCalledTimes(1);
  });

  it("sends the pulses again when the mouse comes to it", async () => {
    render(<HeroScene />);
    await waitFor(() => expect(scene.hold).toHaveBeenCalled());
    fireEvent.pointerEnter(document.querySelector("[role=img]")!);
    expect(scene.replay).toHaveBeenCalledTimes(1);
  });

  it("never loads 3D when motion is turned off", async () => {
    calm = true;
    render(<HeroScene />);
    await settle();
    expect(start).not.toHaveBeenCalled();
  });

  it("keeps the flat picture when the device can't draw 3D", async () => {
    start.mockRejectedValue(new Error("no WebGL"));
    render(<HeroScene />);
    await waitFor(() => expect(start).toHaveBeenCalled());
    await settle();
    expect(isSolid()).toBe(false);
  });

  it("goes back to the flat picture when the graphics card gives up", async () => {
    render(<HeroScene />);
    await waitFor(() => expect(scene.hold).toHaveBeenCalled());
    comeIntoView();
    act(() => start.mock.calls[0][2]());
    expect(isSolid()).toBe(false);
    expect(scene.dispose).toHaveBeenCalledTimes(1);
  });

  it("frees the graphics memory when you leave the page, even while it is still loading", async () => {
    let loaded!: (s: typeof scene) => void;
    start.mockReturnValue(new Promise((resolve) => (loaded = resolve)));
    const { unmount } = render(<HeroScene />);
    await waitFor(() => expect(start).toHaveBeenCalled());
    unmount();
    loaded(scene);
    await waitFor(() => expect(scene.dispose).toHaveBeenCalledTimes(1));
  });
});

describe("worthLoading3d", () => {
  it.each([
    ["an ordinary computer", {}, true],
    ["a browser that says nothing about memory or connection", { deviceMemory: undefined }, true],
    ["someone saving data", { connection: { saveData: true } }, false],
    ["a very slow connection", { connection: { effectiveType: "slow-2g" } }, false],
    ["a fast line far from the server", { connection: { effectiveType: "3g" } }, true],
    ["little memory", { deviceMemory: 2 }, false],
    ["a weak processor", { hardwareConcurrency: 2 }, false],
  ])("%s: %o", (_name, over, expected) => {
    device(over);
    expect(worthLoading3d()).toBe(expected);
  });
});
