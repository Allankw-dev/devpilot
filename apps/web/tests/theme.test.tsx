import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThemeToggle } from "@/components/shell/theme-toggle";
import { applyTheme, readTheme, THEME_INIT_SCRIPT, THEME_KEY, turnTheme } from "@/lib/theme";

describe("theme helpers", () => {
  it("is light by default", () => {
    expect(readTheme()).toBe("light");
  });

  it("applies and remembers the dark theme", () => {
    applyTheme("dark");
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(readTheme()).toBe("dark");
    applyTheme("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("the pre-paint script restores a saved dark theme and leaves light alone", () => {
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement).not.toHaveClass("dark");
    localStorage.setItem(THEME_KEY, "dark");
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement).toHaveClass("dark");
  });
});

describe("turnTheme", () => {
  let calm = false;
  const start = vi.fn();
  const root = document.documentElement;
  const browser = () => {
    vi.stubGlobal("matchMedia", () => ({ matches: calm }));
    Object.defineProperty(document, "startViewTransition", { configurable: true, value: start });
  };
  afterEach(() => {
    calm = false;
    start.mockReset();
    vi.unstubAllGlobals();
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    applyTheme("light");
  });

  it("opens the new theme from the middle of what was pressed, and tidies up", async () => {
    browser();
    let finish = () => {};
    start.mockImplementation((change: () => void) => (change(), { finished: new Promise<void>((r) => (finish = r)) }));
    const button = document.createElement("button");
    button.getBoundingClientRect = () => new DOMRect(100, 20, 40, 20);
    turnTheme("dark", button);
    expect(root).toHaveClass("dark", "theme-turns");
    expect(root.style.getPropertyValue("--turn-at")).toBe("120px 30px");
    // Far enough to cover the corner furthest away.
    expect(parseInt(root.style.getPropertyValue("--turn-to"))).toBeGreaterThanOrEqual(Math.hypot(innerWidth - 120, innerHeight - 30));
    finish();
    await vi.waitFor(() => expect(root).not.toHaveClass("theme-turns"));
  });

  it("changes at once for people who turned motion off, and in browsers that can't do it", () => {
    calm = true;
    browser();
    turnTheme("dark");
    expect(root).toHaveClass("dark");
    delete (document as { startViewTransition?: unknown }).startViewTransition;
    turnTheme("light");
    expect(root).not.toHaveClass("dark");
    expect(start).not.toHaveBeenCalled();
  });

  it("does nothing when that theme is already there", () => {
    browser();
    turnTheme("light");
    expect(start).not.toHaveBeenCalled();
  });
});

describe("<ThemeToggle>", () => {
  it("switches between themes and says what the next click does", async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);
    await user.click(screen.getByRole("button", { name: "Switch to dark theme" }));
    expect(document.documentElement).toHaveClass("dark");
    await user.click(screen.getByRole("button", { name: "Switch to light theme" }));
    expect(document.documentElement).not.toHaveClass("dark");
  });
});
