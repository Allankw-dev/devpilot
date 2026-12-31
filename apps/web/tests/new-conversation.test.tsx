import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EXAMPLES, NewConversation } from "@/components/assistant/new-conversation";
import { ApiError } from "@/lib/api";
import { renderWithQuery, repo } from "./helpers";

const create = vi.fn();
const ask = vi.fn();
const get = vi.fn();
const push = vi.fn();
const summary = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, graphApi: { ...actual.graphApi, summary: (...a: unknown[]) => summary(...a) }, conversationApi: { ...actual.conversationApi, create: (...a: unknown[]) => create(...a), ask: (...a: unknown[]) => ask(...a), get: (...a: unknown[]) => get(...a) } };
});

const ready = { ...repo().index, status: "ready" as const, searchable: true };
const repos = [repo({ id: "r1", full_name: "acme/web", index: ready }), repo({ id: "r2", full_name: "acme/api" })]; // r2 not indexed

beforeEach(() => {
  create.mockReset().mockResolvedValue({ id: "c9" });
  ask.mockReset().mockResolvedValue({});
  get.mockReset().mockResolvedValue({ messages: [] });
  push.mockReset();
  summary.mockReset().mockResolvedValue({ hotspots: [] });
});

describe("<NewConversation>", () => {
  it("asks you to index a repository first when none is indexed", () => {
    renderWithQuery(<NewConversation orgId="org-1" repos={[repo()]} canAsk />);
    expect(screen.getByText("Index a repository to start asking")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to repositories" })).toHaveAttribute("href", "/repositories");
    expect(screen.queryByLabelText("Question")).not.toBeInTheDocument();
  });

  it("only offers indexed repositories", () => {
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    const options = within(screen.getByLabelText("Repository")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["All indexed repositories", "acme/web"]);
  });

  it("creates the conversation, asks, and opens it", async () => {
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.selectOptions(screen.getByLabelText("Repository"), "r1");
    await user.type(screen.getByLabelText("Question"), "Where is login handled?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/assistant?c=c9"));
    expect(create).toHaveBeenCalledWith("token", "org-1", "r1");
    expect(ask).toHaveBeenCalledWith("token", "org-1", "c9", "Where is login handled?");
    expect(get).toHaveBeenCalledWith("token", "org-1", "c9"); // fetched before the page opens
  });

  it("opens the conversation even when fetching it ahead fails", async () => {
    get.mockRejectedValue(new Error("boom"));
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.click(screen.getByRole("button", { name: EXAMPLES[1] }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/assistant?c=c9"));
  });

  it("asks across all repositories when none is chosen", async () => {
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.type(screen.getByLabelText("Question"), "How is billing done?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", undefined));
  });

  it("starts from an example question with one click", async () => {
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.click(screen.getByRole("button", { name: EXAMPLES[1] }));
    await waitFor(() => expect(ask).toHaveBeenCalledWith("token", "org-1", "c9", EXAMPLES[1]));
  });

  it("offers questions about the files most others import, from the map of the chosen repository", async () => {
    const mapped = { ...ready, mapped_at: "2026-12-31T08:00:00Z" };
    const two = [repo({ id: "r1", full_name: "acme/web", index: mapped }), repo({ id: "r2", full_name: "acme/api", index: mapped })];
    summary.mockImplementation(async (_t, _o, id) => ({ hotspots: [{ path: id === "r1" ? "lib/http.ts" : "api/db.py", imported_by: 12 }] }));
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={two} canAsk />);
    expect(await screen.findByRole("heading", { name: "What acme/web leans on" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Repository"), "r2");
    const own = await screen.findByRole("button", { name: "What does api/db.py do, and why do 12 files rely on it?" });
    await user.click(own);
    await waitFor(() => expect(ask).toHaveBeenCalledWith("token", "org-1", "c9", "What does api/db.py do, and why do 12 files rely on it?"));
    expect(create).toHaveBeenCalledWith("token", "org-1", "r2");
  });

  it("works without the map: the general questions stay", async () => {
    summary.mockRejectedValue(new Error("boom"));
    const mapped = [repo({ id: "r1", index: { ...ready, mapped_at: "2026-12-31T08:00:00Z" } })];
    renderWithQuery(<NewConversation orgId="org-1" repos={mapped} canAsk />);
    await waitFor(() => expect(summary).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: EXAMPLES[0] })).toBeInTheDocument();
    expect(screen.queryByText(/leans on/)).not.toBeInTheDocument();
  });

  it("shows the question and that it is being answered, and takes no second one meanwhile", async () => {
    ask.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.click(screen.getByRole("button", { name: EXAMPLES[1] }));
    expect(await screen.findByRole("heading", { name: EXAMPLES[1] })).toBeInTheDocument();
    expect(screen.getByText("Searching the code and writing an answer…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: EXAMPLES[0] })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Thinking…" })).toBeDisabled();
    expect(screen.getByLabelText("Repository")).toBeDisabled();
  });

  it("shows the server's reason and retries into the same conversation, not a new one", async () => {
    ask.mockRejectedValueOnce(new ApiError("The AI provider's daily request quota is used up.", 429));
    const user = userEvent.setup();
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk />);
    await user.type(screen.getByLabelText("Question"), "Where is login handled?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("daily request quota is used up");
    expect(push).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/assistant?c=c9"));
    expect(create).toHaveBeenCalledTimes(1); // no orphan conversations
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("is read-only for viewers", () => {
    renderWithQuery(<NewConversation orgId="org-1" repos={repos} canAsk={false} />);
    expect(screen.getByText(/Viewers can read conversations but not ask/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Question")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: EXAMPLES[0] })).not.toBeInTheDocument();
  });
});
