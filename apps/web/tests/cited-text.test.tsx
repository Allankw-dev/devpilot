import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CitedText } from "@/components/assistant/cited-text";
import { answer, repo } from "./helpers";

const [first] = answer().citations;
if (!first) throw new Error("the sample answer has a source");
const citations = [first, { ...first, n: 2, path: "auth/session.py", symbol: null }];
const repos = new Map([["repo-1", repo({ id: "repo-1" })]]);
const thread = () => document.querySelector("[data-thread]");
const source = (n: number) => document.querySelector(`[data-source="${n}"]`);

/** jsdom has no layout, so each part gets its place here: the text on the left, the sources at `sourcesAt`. */
function layout(sourcesAt: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.matches("[data-source]")) return new DOMRect(sourcesAt, 40, 200, 30);
    if (this.matches("[data-cite]")) return new DOMRect(120, 10, 16, 16);
    return new DOMRect(0, 0, 500, 200);
  });
}

afterEach(() => vi.restoreAllMocks());
const show = () => render(<CitedText text="Login is here [1] and sessions there [2]." citations={citations} repos={repos} />);

describe("<CitedText>", () => {
  it("draws a thread from a mark to its source, and lights only that source", async () => {
    layout(540);
    const user = userEvent.setup();
    show();
    expect(thread()).toBeNull();
    await user.hover(screen.getByRole("link", { name: "[2]" }));
    expect(thread()).toHaveAttribute("data-thread", "2");
    expect(source(2)).toHaveClass("bg-primary/10");
    expect(source(1)).not.toHaveClass("bg-primary/10");
  });

  it("does the same for the keyboard, and from a source back to the text", async () => {
    layout(540);
    const user = userEvent.setup();
    show();
    await user.tab();
    expect(screen.getByRole("link", { name: "[1]" })).toHaveFocus();
    expect(thread()).toHaveAttribute("data-thread", "1");
    await user.tab();
    await user.tab();
    expect(screen.getByRole("link", { name: "auth/login.py:10-42" })).toHaveFocus();
    expect(thread()).toHaveAttribute("data-thread", "1");
  });

  it("only lights the source when the sources stand below the text", async () => {
    layout(0);
    const user = userEvent.setup();
    show();
    await user.hover(screen.getByRole("link", { name: "[1]" }));
    expect(source(1)).toHaveClass("bg-primary/10");
    expect(thread()).toBeNull();
  });

  it("takes the thread away when the page scrolls, because it would no longer fit", async () => {
    layout(540);
    const user = userEvent.setup();
    show();
    await user.hover(screen.getByRole("link", { name: "[1]" }));
    act(() => void window.dispatchEvent(new Event("scroll")));
    expect(thread()).toBeNull();
  });

  it("shows no list of sources when nothing was cited", () => {
    render(<CitedText text="The code found doesn't say." citations={[]} repos={repos} />);
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });
});
