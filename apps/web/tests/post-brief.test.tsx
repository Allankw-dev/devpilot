import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MergeBriefCard } from "@/components/code-reviews/merge-brief";
import { ApiError, type MergeBrief } from "@/lib/api";
import { renderWithQuery } from "./helpers";

const brief = vi.fn();
const briefComment = vi.fn();
const postBrief = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    reviewApi: {
      ...actual.reviewApi,
      brief: (...a: unknown[]) => brief(...a),
      briefComment: (...a: unknown[]) => briefComment(...a),
      postBrief: (...a: unknown[]) => postBrief(...a),
    },
  };
});

const URL = "https://github.com/acme/web/pull/7#issuecomment-1";
const data = (over: Partial<MergeBrief> = {}): MergeBrief => ({
  review_status: "none", review_stale: false, review_read_nothing: false, reviewed_commit: null, index_status: "ready", indexed_commit: "4f2a91c0aa",
  complete: true, findings: 0, unplaced_findings: 0, can_comment: true, comment_url: null, commented_at: null,
  files: [{ path: "a.py", status: "modified", look_first: true, findings: 0, serious: 0, worst: null, state: "known", is_test: false, total: 6, tests: 0 }],
  ...over,
});
const text = { body: "### Merge brief\n\n1. `a.py` <b>bold</b>", digest: "d1", public: false, url: null };
const render = (canPost = true) => renderWithQuery(<MergeBriefCard orgId="org-1" prId="pr-1" version="v1" canPost={canPost} />);

beforeEach(() => {
  brief.mockReset().mockResolvedValue(data());
  briefComment.mockReset().mockResolvedValue(text);
  postBrief.mockReset().mockResolvedValue({ url: URL, updated: false, posted_at: new Date().toISOString() });
});

describe("posting the merge brief", () => {
  it("shows the exact comment first and posts only what was confirmed", async () => {
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Post to GitHub" }));
    const step = await screen.findByRole("region", { name: "Comment to post" });
    expect(await within(step).findByText(/1\. `a\.py` <b>bold<\/b>/)).toBeInTheDocument(); // as text, not HTML
    expect(postBrief).not.toHaveBeenCalled();
    await user.click(within(step).getByRole("button", { name: "Post this comment" }));
    await waitFor(() => expect(postBrief).toHaveBeenCalledWith("token", "org-1", "pr-1", "d1"));
    expect(await screen.findByRole("status")).toHaveTextContent("Posted.");
    expect(screen.getByRole("link", { name: /Comment on GitHub/ })).toHaveAttribute("href", URL);
  });

  it("posts nothing when cancelled", async () => {
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Post to GitHub" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("region", { name: "Comment to post" })).not.toBeInTheDocument();
    expect(postBrief).not.toHaveBeenCalled();
  });

  it("warns that a public repository's comment can be read by anyone", async () => {
    briefComment.mockResolvedValue({ ...text, public: true });
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Post to GitHub" }));
    expect(await screen.findByText(/repository is public, so anyone can read it/)).toBeInTheDocument();
  });

  it("says it replaces the comment that is already there", async () => {
    brief.mockResolvedValue(data({ comment_url: URL, commented_at: new Date().toISOString() }));
    briefComment.mockResolvedValue({ ...text, url: URL });
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Update on GitHub" }));
    expect(await screen.findByText(/will replace the comment already/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update this comment" })).toBeEnabled();
  });

  it("makes people read a changed brief again before posting", async () => {
    postBrief.mockRejectedValueOnce(new ApiError("The brief changed since you saw it, so nothing was posted.", 409));
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Post to GitHub" }));
    await user.click(await screen.findByRole("button", { name: "Post this comment" }));
    expect(await screen.findByText(/nothing was posted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Post this comment" })).not.toBeInTheDocument();
    briefComment.mockResolvedValue({ ...text, body: "new text", digest: "d2" });
    await user.click(screen.getByRole("button", { name: "Read it again" }));
    expect(await screen.findByText("new text")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Post this comment" }));
    await waitFor(() => expect(postBrief).toHaveBeenLastCalledWith("token", "org-1", "pr-1", "d2"));
  });

  it("can't be confirmed when the comment couldn't be prepared", async () => {
    briefComment.mockRejectedValue(new ApiError("Could not reach GitHub", 502));
    const user = userEvent.setup();
    render();
    await user.click(await screen.findByRole("button", { name: "Post to GitHub" }));
    expect(await screen.findByText("Could not reach GitHub")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post this comment" })).toBeDisabled();
  });

  it("offers nothing when an admin hasn't allowed it", async () => {
    brief.mockResolvedValue(data({ can_comment: false }));
    render();
    expect(await screen.findByText("Look at these first")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /GitHub/ })).not.toBeInTheDocument();
  });

  it("shows viewers where it was posted, without a button", async () => {
    brief.mockResolvedValue(data({ comment_url: URL, commented_at: new Date().toISOString() }));
    render(false);
    expect(await screen.findByRole("link", { name: /Comment on GitHub/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /GitHub/ })).not.toBeInTheDocument();
  });
});
