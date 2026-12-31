import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "@/components/shell/command-palette";
import { matches } from "@/lib/fuzzy";
import { pull, renderWithQuery, repo } from "./helpers";

const push = vi.fn();
const list = vi.fn();
const repos = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    orgApi: { ...actual.orgApi, repos: (...a: unknown[]) => repos(...a) },
    reviewApi: { ...actual.reviewApi, list: (...a: unknown[]) => list(...a) },
  };
});

// jsdom has no showModal; the browser's own keyboard trap and Escape are checked in a real browser.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
beforeEach(() => {
  push.mockReset();
  list.mockReset().mockResolvedValue([pull({ title: "Retry card payments" })]);
  repos.mockReset().mockResolvedValue([repo({ full_name: "acme/web" })]);
});

const open = (onClose = vi.fn()) => {
  renderWithQuery(<CommandPalette orgId="org-1" open onClose={onClose} />);
  return { onClose, user: userEvent.setup(), input: screen.getByRole("combobox") };
};

describe("matches", () => {
  it("finds every word in any order, whatever the case or accents", () => {
    expect(matches("pay RETRY", "Retry card payments")).toBe(true);
    expect(matches("resume", "Résumé parser")).toBe(true);
    expect(matches("pay refund", "Retry card payments")).toBe(false);
    expect(matches("  ", "anything")).toBe(true);
  });
});

describe("<CommandPalette>", () => {
  it("renders nothing to search while closed", () => {
    renderWithQuery(<CommandPalette orgId="org-1" open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });

  it("goes to a pull request by part of its name with Enter", async () => {
    const { user, input, onClose } = open();
    await screen.findByRole("option", { name: /Retry card payments/ });
    await user.type(input, "pay retry{Enter}");
    expect(push).toHaveBeenCalledWith("/code-reviews/pr-1");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves with the arrows, round the ends, and tells screen readers where it is", async () => {
    const { user, input } = open();
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.type(input, "{ArrowDown}");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);
    await user.type(input, "{ArrowUp}{ArrowUp}");
    expect(screen.getByRole("option", { name: "Switch between light and dark" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens a repository with a click", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("option", { name: /acme\/web The web app/ }));
    expect(push).toHaveBeenCalledWith("/repositories/repo-1");
  });

  it("says when nothing matches, and Enter then does nothing", async () => {
    const { user, input, onClose } = open();
    await screen.findByRole("option", { name: /Retry card payments/ });
    await user.type(input, "zzz{Enter}");
    expect(screen.getByText("Nothing here is called “zzz”.")).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("doesn't claim there is nothing while it is still loading", async () => {
    list.mockReturnValue(new Promise(() => {}));
    const { user, input } = open();
    await user.type(input, "zzz");
    expect(screen.getByText("Still loading your repositories…")).toBeInTheDocument();
  });

  it("keeps the pages when the rest can't be loaded, and says so", async () => {
    list.mockRejectedValue(new Error("boom"));
    open();
    await waitFor(() => expect(screen.getByText(/couldn’t be loaded/)).toBeInTheDocument());
    expect(screen.getByRole("option", { name: "Dashboard" })).toBeInTheDocument();
  });
});
