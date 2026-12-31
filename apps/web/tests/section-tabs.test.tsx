import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SectionTabs } from "@/components/ui/section-tabs";

afterEach(() => vi.restoreAllMocks());

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "issues", label: "Issues", count: 3 },
  { id: "map", label: "Dependencies" },
];

function show(active: string) {
  return <SectionTabs label="Sections" active={active} tabs={TABS} hrefFor={(id) => `/repo?tab=${id}`} />;
}

describe("<SectionTabs>", () => {
  it("marks one tab as the current page, and moves the mark with it", () => {
    const { rerender } = render(show("overview"));
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    rerender(show("issues"));
    expect(screen.getByRole("link", { name: /Issues/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("brings the chosen tab to the middle when the tabs run off a phone's edge", () => {
    // The test page has no layout: give the row 300px and a tab 100px, 500px along it.
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(500);
    render(show("map"));
    expect(screen.getByRole("navigation", { name: "Sections" }).scrollLeft).toBe(400);
  });
});
