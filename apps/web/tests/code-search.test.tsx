import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CodeSearch, EXAMPLES } from "@/components/code-search";
import { ApiError, type SearchHit } from "@/lib/api";
import { repo } from "./helpers";

const search = vi.fn();
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, codeApi: { ...actual.codeApi, search: (...a: unknown[]) => search(...a) } };
});

const SHA = "fedcba9876543210fedcba9876543210fedcba98";
const index = { ...repo().index, status: "ready" as const, searchable: true, mapped_at: "2026-12-31T08:00:00Z" };
const repos = [repo({ id: "r1", full_name: "acme/web", html_url: "https://github.com/acme/web", index }), repo({ id: "r2", full_name: "acme/api" })];
const hit = (over: Partial<SearchHit> = {}): SearchHit => ({
  repository_id: "r1",
  repository: "acme/web",
  path: "auth/login.py",
  start_line: 10,
  end_line: 11,
  symbol: "login_user",
  language: "python",
  score: 0.72,
  content: "def login_user(name):\n    return check(name)",
  also_in: [],
  commit_sha: SHA,
  ...over,
});
const two = [hit(), hit({ path: "docs/auth.md", language: "markdown", symbol: null, start_line: 1, end_line: 1, content: "# Signing in", score: 0.6 })];

let client: QueryClient;
const show = () =>
  render(
    <QueryClientProvider client={client}>
      <CodeSearch orgId="org-1" repos={repos} />
    </QueryClientProvider>,
  );
const box = () => screen.getByRole("searchbox", { name: "What are you looking for?" });
const row = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  search.mockReset().mockResolvedValue({ results: two });
});

describe("<CodeSearch>", () => {
  it("searches the chosen repository and offers only searchable ones", async () => {
    const user = userEvent.setup();
    show();
    expect(screen.getByRole("button", { name: "Search" })).toBeDisabled();
    const choice = screen.getByLabelText("Repository");
    expect(within(choice).getAllByRole("option").map((o) => o.textContent)).toEqual(["All indexed repositories", "acme/web"]);
    await user.selectOptions(choice, "r1");
    await user.type(box(), "  where is login checked {Enter}");
    await waitFor(() => expect(search).toHaveBeenCalledWith("token", "org-1", { query: "where is login checked", repository_id: "r1" }));
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("shows the closest code first with its own line numbers, your words marked, and where to go from it", async () => {
    const user = userEvent.setup();
    show();
    await user.type(box(), "where is login checked{Enter}");
    const code = await screen.findByRole("region", { name: "auth/login.py, lines 10-11" });
    expect(screen.getByRole("status")).toHaveTextContent("2 places in 2 files");
    expect(within(code).getByText("10")).toBeInTheDocument();
    expect([...code.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["login", "check"]);
    expect(within(code).getByRole("link", { name: "Whole file" })).toHaveAttribute("href", "/repositories/r1?tab=files&path=auth%2Flogin.py");
    expect(within(code).getByRole("link", { name: "Its map" })).toHaveAttribute("href", "/repositories/r1?tab=dependencies&file=auth%2Flogin.py");
    expect(within(code).getByRole("link", { name: "GitHub" })).toHaveAttribute("href", `https://github.com/acme/web/blob/${SHA}/auth/login.py#L10-L11`);
    expect(screen.queryByText(/%/)).not.toBeInTheDocument(); // a closeness is no percentage of anything
  });

  it("moves through the results with the arrow keys, and stops at the ends", async () => {
    const user = userEvent.setup();
    show();
    await user.type(box(), "login{Enter}");
    await user.click(await screen.findByRole("button", { name: /login\.py/ }));
    await user.keyboard("{ArrowDown}");
    expect(row(/docs\/auth\.md/)).toHaveFocus();
    expect(row(/docs\/auth\.md/)).toHaveAttribute("aria-current", "true");
    const code = screen.getByRole("region", { name: "docs/auth.md, lines 1-1" });
    expect(within(code).queryByRole("link", { name: "Its map" })).not.toBeInTheDocument(); // a text file isn't on the map
    await user.keyboard("{ArrowDown}");
    expect(row(/docs\/auth\.md/)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(row(/login\.py/)).toHaveAttribute("aria-current", "true");
  });

  it("lights the tick of the result you look at", async () => {
    const user = userEvent.setup();
    show();
    await user.type(box(), "login{Enter}");
    await screen.findByRole("region", { name: /auth\/login\.py/ });
    const tick = (n: number) => document.querySelector(`[data-tick="${n}"] > span`);
    expect(tick(0)).toHaveClass("bg-primary");
    await user.hover(row(/docs\/auth\.md/));
    expect(tick(1)).toHaveClass("bg-foreground");
    await user.click(row(/docs\/auth\.md/));
    expect(tick(1)).toHaveClass("bg-primary");
    expect(tick(0)).not.toHaveClass("bg-primary");
  });

  it("keeps the search and the chosen result when you come back, without asking again", async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    await user.type(box(), "login{Enter}");
    await user.click(await screen.findByRole("button", { name: /docs\/auth\.md/ }));
    unmount();
    show();
    expect(box()).toHaveValue("login");
    expect(screen.getByRole("region", { name: "docs/auth.md, lines 1-1" })).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("runs an example with one press", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: EXAMPLES[0] }));
    expect(box()).toHaveValue(EXAMPLES[0]);
    await waitFor(() => expect(search).toHaveBeenCalledWith("token", "org-1", { query: EXAMPLES[0] }));
    expect(await screen.findByRole("region", { name: /auth\/login\.py/ })).toBeInTheDocument();
    expect(screen.queryByText("For example")).not.toBeInTheDocument();
  });

  it("shows the server's reason and tries the same search again", async () => {
    search.mockRejectedValueOnce(new ApiError("Too many searches. Try again in a minute.", 429));
    const user = userEvent.setup();
    show();
    await user.type(box(), "login{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many searches");
    await user.type(box(), " and more"); // not sent yet
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: /auth\/login\.py/ })).toBeInTheDocument();
    expect(search).toHaveBeenLastCalledWith("token", "org-1", { query: "login" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says when nothing was found, when code is copied elsewhere, and when a long piece was cut", async () => {
    search.mockResolvedValueOnce({ results: [] });
    search.mockResolvedValueOnce({ results: [hit({ end_line: 30, content: "one\ntwo\nthr", also_in: ["old/login.py"], symbol: "a, b, c, d" })] });
    const user = userEvent.setup();
    show();
    await user.type(box(), "login{Enter}");
    expect(await screen.findByText("Nothing found.")).toBeInTheDocument();
    await user.type(box(), "s{Enter}");
    expect(await screen.findByText("old/login.py")).toBeInTheDocument();
    expect(screen.getByText(/19 more lines belong to this/)).toBeInTheDocument();
    expect(screen.queryByText("thr")).not.toBeInTheDocument();
    expect(screen.getByText("a, b and 2 more")).toBeInTheDocument();
    expect(document.querySelector("[data-closeness]")).toBeNull(); // one result has nothing to be compared with
  });

  it("shows code as text, never as markup", async () => {
    search.mockResolvedValue({ results: [hit({ content: '<img src=x onerror="login()">\n<script>login()</script>' })] });
    const user = userEvent.setup();
    show();
    await user.type(box(), "login{Enter}");
    const code = await screen.findByRole("region", { name: /auth\/login\.py/ });
    expect(code.querySelector("img, script")).toBeNull();
    expect(code).toHaveTextContent("<script>login()</script>");
  });
});
