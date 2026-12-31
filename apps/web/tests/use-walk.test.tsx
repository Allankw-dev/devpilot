import { render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useWalk } from "@/lib/use-walk";

const animate = vi.fn();
let calm = false;

/** jsdom has no layout: a disc stands at the left of its step, and each step lies 100px further. */
beforeEach(() => {
  calm = false;
  animate.mockReset();
  Object.defineProperty(HTMLElement.prototype, "animate", { configurable: true, value: animate });
  vi.stubGlobal("matchMedia", () => ({ matches: calm }));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
    return this.parentElement;
  });
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
    return Number(this.dataset.x ?? 0);
  });
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
});

function Steps({ on }: { on: Record<string, number> }) {
  const box = useRef<HTMLDivElement>(null);
  useWalk(box);
  return (
    <div ref={box}>
      {[0, 1].map((step) => (
        <div key={step} data-x={step * 100}>
          {Object.keys(on)
            .filter((name) => on[name] === step)
            .map((name) => (
              <i key={name} data-walker={name} />
            ))}
        </div>
      ))}
    </div>
  );
}

describe("useWalk", () => {
  it("stays still at first, then moves who changed steps from where they stood, and nobody else", () => {
    const { rerender } = render(<Steps on={{ ada: 0, grace: 0 }} />);
    expect(animate).not.toHaveBeenCalled();
    rerender(<Steps on={{ ada: 0, grace: 1 }} />);
    expect(animate).toHaveBeenCalledOnce();
    expect(animate.mock.calls[0][0][0]).toEqual({ translate: "-100px 0px" });
    expect(animate.mock.calls[0][0].at(-1)).toEqual({ translate: "0px 0px" });
  });

  it("lets a new one pop in where they stand", () => {
    const { rerender } = render(<Steps on={{ ada: 0 }} />);
    rerender(<Steps on={{ ada: 0, linus: 1 }} />);
    expect(animate).toHaveBeenCalledOnce();
    expect(animate.mock.calls[0][0][0]).toEqual({ scale: 0.4, opacity: 0 });
  });

  it("moves nobody for people who turned motion off", () => {
    calm = true;
    const { rerender } = render(<Steps on={{ ada: 0 }} />);
    rerender(<Steps on={{ ada: 1, linus: 1 }} />);
    expect(animate).not.toHaveBeenCalled();
  });

  it("moves nobody when only the window changed its width", () => {
    const { rerender } = render(<Steps on={{ ada: 0 }} />);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    rerender(<Steps on={{ ada: 1 }} />);
    expect(animate).not.toHaveBeenCalled();
  });
});
