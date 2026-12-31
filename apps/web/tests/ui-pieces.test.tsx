import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { RiskMark } from "@/components/risk-mark";
import { Avatar, initials } from "@/components/ui/avatar";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import type { ReviewBrief } from "@/lib/api";

describe("initials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["ada", "AD"],
    ["Maria del Carmen Ruiz", "MR"],
    ["  ", "?"],
  ])("%s → %s", (name, expected) => expect(initials(name)).toBe(expected));
});

describe("<Avatar>", () => {
  it("shows a bot as a bot, and is silent for screen readers because the name stands beside it", () => {
    const { container } = render(<Avatar name="dependabot[bot]" />);
    expect(container.querySelector("svg")).not.toBeNull();
    expect(container).toHaveTextContent("");
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });
});

describe("<RiskMark>", () => {
  const review = (over: Partial<ReviewBrief>): ReviewBrief => ({
    id: "r", status: "ready", risk: "low", open_findings: 0, serious_findings: 0, finished_at: null, stale: false, error: null, automatic: false, ...over,
  });

  it("colours only what needs care: low risk stays neutral, never green", () => {
    const { container, rerender } = render(<RiskMark review={review({ risk: "low" })} />);
    expect(container.innerHTML).not.toMatch(/success|danger|warning/);
    rerender(<RiskMark review={review({ risk: "medium" })} />);
    expect(container.innerHTML).toMatch(/warning/);
    rerender(<RiskMark review={review({ risk: "high" })} />);
    expect(container.innerHTML).toMatch(/danger/);
  });

  it("has a mark for every other state", () => {
    const states = [null, review({ status: "running" }), review({ status: "failed" }), review({ status: "cancelled" }), review({ risk: null })];
    for (const state of states) {
      const { container, unmount } = render(<RiskMark review={state} />);
      expect(container.querySelector("svg")).not.toBeNull();
      unmount();
    }
  });
});

describe("<Segmented>", () => {
  it("marks the chosen option and reports a new choice", async () => {
    const onChange = vi.fn();
    const options = [{ value: "open", label: "Open" }, { value: "all", label: "All" }];
    render(<Segmented label="State" value="open" onChange={onChange} options={options} />);
    expect(screen.getByRole("button", { name: "Open" })).toHaveAttribute("aria-pressed", "true");
    await userEvent.setup().click(screen.getByRole("button", { name: "All" }));
    expect(onChange).toHaveBeenCalledWith("all");
  });
});

describe("<SkeletonRows>", () => {
  it("says what is loading", () => {
    render(<SkeletonRows label="Loading pull requests…" rows={3} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading pull requests…");
  });
});
