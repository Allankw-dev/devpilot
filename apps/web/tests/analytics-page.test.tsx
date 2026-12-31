import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AnalyticsPage } from "@/components/analytics/analytics-page";
import { type AiUsageDetail, type Analytics, ApiError } from "@/lib/api";
import { ORG, renderWithQuery } from "./helpers";

const analyticsGet = vi.fn();
const usageGet = vi.fn();
let currentOrg: typeof ORG | null = ORG;

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: currentOrg, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    analyticsApi: { get: (...a: unknown[]) => analyticsGet(...a) },
    aiApi: { ...actual.aiApi, usage: (...a: unknown[]) => usageGet(...a) },
  };
});

const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
const DAYS = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];

function activity(over: Partial<Analytics> = {}): Analytics {
  return {
    days: 30, since: DAYS[0],
    reviews_finished: 4, ci_analyses_finished: 2, runs_succeeded: 8, runs_failed: 2, ci_success_rate: 0.8,
    avg_review_seconds: 95, avg_ci_analysis_seconds: 12,
    findings_by_severity: SEVERITIES.map((severity, i) => ({ severity, count: i })),
    by_day: [
      { day: DAYS[0], reviews_finished: 0, ci_analyses_finished: 0, runs_succeeded: 0, runs_failed: 0 },
      { day: DAYS[1], reviews_finished: 3, ci_analyses_finished: 1, runs_succeeded: 1, runs_failed: 1 },
      { day: DAYS[2], reviews_finished: 0, ci_analyses_finished: 0, runs_succeeded: 0, runs_failed: 0 },
      { day: DAYS[3], reviews_finished: 1, ci_analyses_finished: 1, runs_succeeded: 7, runs_failed: 1 },
    ],
    ...over,
  };
}
const NOTHING = activity({
  reviews_finished: 0, ci_analyses_finished: 0, runs_succeeded: 0, runs_failed: 0, ci_success_rate: null, avg_review_seconds: null, avg_ci_analysis_seconds: null,
  findings_by_severity: SEVERITIES.map((severity) => ({ severity, count: 0 })),
  by_day: DAYS.map((day) => ({ day, reviews_finished: 0, ci_analyses_finished: 0, runs_succeeded: 0, runs_failed: 0 })),
});

const row = { operations: 0, provider_calls: 0, errors: 0, input_tokens: 0, output_tokens: 0 };
function usage(over: Partial<AiUsageDetail> = {}): AiUsageDetail {
  return {
    ...row, days: 30, since: DAYS[0], operations: 10, provider_calls: 12, errors: 1, input_tokens: 1000, output_tokens: 500,
    avg_latency_ms: 2400, calls_last_24h: 5, daily_limit: null, quota_hit_at: null,
    by_day: DAYS.map((day, i) => (i === 1 ? { ...row, day, operations: 10, provider_calls: 12, errors: 1, input_tokens: 1000, output_tokens: 500 } : { ...row, day })),
    by_feature: [
      { ...row, feature: "ci", provider_calls: 2, input_tokens: 100 },
      { ...row, feature: "review", provider_calls: 10, errors: 1, input_tokens: 900, output_tokens: 500 },
    ],
    by_model: [{ model: "some-model", operations: 10, provider_calls: 12, errors: 1, calls_last_24h: 5 }],
    errors_by_code: [{ code: "timeout", count: 1 }],
    ...over,
  };
}
const NO_USAGE = usage({ ...row, avg_latency_ms: null, calls_last_24h: 0, by_day: DAYS.map((day) => ({ ...row, day })), by_feature: [], by_model: [], errors_by_code: [] });

beforeEach(() => {
  currentOrg = ORG;
  analyticsGet.mockReset().mockResolvedValue(activity());
  usageGet.mockReset().mockResolvedValue(usage());
});

const recorder = () => screen.findByRole("region", { name: "Day by day" });
const track = (name: string) => screen.getByRole("region", { name });
/** The page once both reports are on it. */
async function show() {
  const page = renderWithQuery(<AnalyticsPage />);
  await screen.findByRole("complementary", { name: "AI allowance" });
  return page;
}

describe("<AnalyticsPage>", () => {
  it("asks you to create a workspace first when you have none", () => {
    currentOrg = null;
    renderWithQuery(<AnalyticsPage />);
    expect(screen.getByText(/Create a workspace on the dashboard first/)).toBeInTheDocument();
    expect(analyticsGet).not.toHaveBeenCalled();
  });

  it("says in words that it is loading", () => {
    analyticsGet.mockReturnValue(new Promise(() => {}));
    renderWithQuery(<AnalyticsPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
  });

  it("shows the whole period first: success rate, work, calls and tokens", async () => {
    await show();
    expect(track("CI runs")).toHaveTextContent("80%passed8 passed2 failed");
    expect(track("AI work finished")).toHaveTextContent("6results4 reviews2 CI analyses");
    expect(track("AI calls")).toHaveTextContent("12to the provider12 calls1 request failed");
    expect(track("Tokens")).toHaveTextContent("1.5Ktokens1,000 sent500 received");
    expect(analyticsGet).toHaveBeenCalledWith("token", "org-1", 30);
    expect(usageGet).toHaveBeenCalledWith("token", "org-1", 30);
  });

  it("explains a track without data instead of drawing nothing or a 0%", async () => {
    analyticsGet.mockResolvedValue({ ...NOTHING, days: 30 });
    await show();
    expect(track("CI runs")).toHaveTextContent("No finished CI runs in these 4 days.");
    expect(track("CI runs")).not.toHaveTextContent("0%");
    expect(track("AI work finished")).toHaveTextContent("No finished reviews or CI analyses");
    expect(screen.getByText("No finished reviews in the last 30 days.")).toBeInTheDocument();
  });

  it("offers the longest period when nothing happened, and repositories when even that is empty", async () => {
    analyticsGet.mockImplementation(async (_t, _o, days: number) => ({ ...NOTHING, days }));
    usageGet.mockImplementation(async (_t, _o, days: number) => ({ ...NO_USAGE, days }));
    renderWithQuery(<AnalyticsPage />);
    expect(await screen.findByRole("heading", { name: "Nothing happened in the last 30 days" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Look at 90 days" }));
    expect(await screen.findByRole("heading", { name: "Nothing happened in the last 90 days" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to repositories" })).toHaveAttribute("href", "/repositories");
  });

  it("reloads for the period you pick, and keeps the old numbers on the page until then", async () => {
    await show();
    analyticsGet.mockReturnValue(new Promise(() => {}));
    await userEvent.click(screen.getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(analyticsGet).toHaveBeenCalledWith("token", "org-1", 7));
    expect(usageGet).toHaveBeenCalledWith("token", "org-1", 7);
    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    expect(track("CI runs")).toHaveTextContent("80%");
  });

  it("says these are activity counts, not productivity", async () => {
    await show();
    expect(screen.getByText(/not a measure of developer productivity/)).toBeInTheDocument();
  });
});

describe("reading one day", () => {
  it("follows the arrow keys, stops at both ends, and goes back to the whole period with Escape", async () => {
    await show();
    const day = screen.getByRole("slider", { name: "Day" });
    expect(day).toHaveAttribute("aria-valuetext", expect.stringContaining("All 4 days"));

    fireEvent.keyDown(day, { key: "ArrowLeft" });
    expect(within(await recorder()).getByRole("heading", { level: 2 })).toHaveTextContent("Thursday, December 31");
    expect(track("CI runs")).toHaveTextContent("88%passed7 passed1 failed");
    fireEvent.keyDown(day, { key: "ArrowRight" });
    expect(day).toHaveAttribute("aria-valuenow", "4");

    fireEvent.keyDown(day, { key: "Home" });
    expect(day).toHaveAttribute("aria-valuenow", "1");
    expect(track("CI runs")).toHaveTextContent("–no finished runs");
    fireEvent.keyDown(day, { key: "ArrowLeft" });
    expect(day).toHaveAttribute("aria-valuenow", "1");

    fireEvent.keyDown(day, { key: "Escape" });
    expect(track("CI runs")).toHaveTextContent("80%");
  });

  it("tells all numbers of the day in words", async () => {
    await show();
    const day = screen.getByRole("slider", { name: "Day" });
    fireEvent.keyDown(day, { key: "Home" });
    fireEvent.keyDown(day, { key: "ArrowRight" });
    expect(day).toHaveAttribute(
      "aria-valuetext",
      "Tuesday, December 29. CI runs: 1 passed, 1 failed. AI work finished: 3 reviews, 1 CI analysis. AI calls: 12 calls, 1 request failed. Tokens: 1,000 sent, 500 received",
    );
  });

  it("follows the mouse, keeps a day that is clicked, and lets go of it at a second click", async () => {
    await show();
    const strip = document.querySelector<HTMLElement>('[data-strip="CI runs"]')!;
    vi.spyOn(strip, "getBoundingClientRect").mockReturnValue({ left: 100, width: 400 } as DOMRect);
    const title = () => within(track("CI runs").parentElement!).getByRole("heading", { level: 2 });

    fireEvent.pointerMove(strip, { clientX: 250 });
    expect(title()).toHaveTextContent("Tuesday, December 29");
    fireEvent.pointerLeave(strip);
    expect(title()).toHaveTextContent("The last 4 days");

    fireEvent.click(strip, { clientX: 499 });
    fireEvent.pointerLeave(strip);
    expect(title()).toHaveTextContent("Thursday, December 31");
    fireEvent.click(strip, { clientX: 499 });
    expect(title()).toHaveTextContent("The last 4 days");
  });

  it("goes to a day that stands out, and back", async () => {
    await show();
    const found = screen.getByRole("button", { name: /Most failed CI runs/ });
    expect(found).toHaveTextContent("Dec 31 1 of 8 runs");
    await userEvent.click(found);
    expect(found).toHaveAttribute("aria-pressed", "true");
    expect(track("AI calls")).toHaveTextContent("0to the provider");
    await userEvent.click(screen.getByRole("button", { name: "All 4 days" }));
    expect(track("AI calls")).toHaveTextContent("12to the provider");
  });
});

describe("the AI calls", () => {
  it("lists what they were for, the most first, and the models on request", async () => {
    await show();
    const names = () => screen.getAllByRole("rowheader").map((cell) => cell.textContent).slice(0, 2);
    expect(names()).toEqual(["Pull request review", "CI analysis"]);
    expect(screen.getByText("12 calls for 10 requests. A repeated try is a call too.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "By model" }));
    expect(screen.getByRole("columnheader", { name: "Last 24 h" })).toBeInTheDocument();
    expect(names()[0]).toBe("some-model");
  });

  it("shows how long things take and what went wrong", async () => {
    await show();
    const aside = screen.getByRole("complementary", { name: "AI allowance" });
    expect(aside).toHaveTextContent("Average review1 min 35 s");
    expect(aside).toHaveTextContent("Average CI analysis12 s");
    expect(aside).toHaveTextContent("Average AI answer2.4 s");
    expect(aside).toHaveTextContent("Failed requests1 of 10");
    expect(aside).toHaveTextContent("Provider timed out1");
  });

  it("leaves out averages of nothing", async () => {
    analyticsGet.mockResolvedValue(activity({ avg_review_seconds: null, avg_ci_analysis_seconds: null }));
    usageGet.mockResolvedValue(usage({ avg_latency_ms: null }));
    await show();
    expect(screen.queryByText("Average review")).not.toBeInTheDocument();
    expect(screen.getByRole("complementary")).toHaveTextContent("Average AI answer–");
  });

  it.each([
    [5, 20, null],
    [17, 20, "Close to the daily limit."],
    [25, 20, "The daily limit is reached."],
  ])("measures %i calls against a limit of %i", async (calls, limit, words) => {
    usageGet.mockResolvedValue(usage({ calls_last_24h: calls, daily_limit: limit }));
    await show();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(Math.min(calls, limit)));
    if (words) expect(screen.getByText(words)).toBeInTheDocument();
    else expect(screen.queryByText(/daily limit/)).not.toBeInTheDocument();
  });

  it("warns for a day after the provider said that its quota is used up", async () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600 * 1000).toISOString();
    usageGet.mockResolvedValue(usage({ quota_hit_at: hoursAgo(2) }));
    const { unmount } = await show();
    expect(screen.getByRole("alert")).toHaveTextContent("The provider’s daily quota is used up");
    unmount();
    usageGet.mockResolvedValue(usage({ quota_hit_at: hoursAgo(30) }));
    await show();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("the reviews and the table", () => {
  it("says how many findings of each severity there were, zeros too", async () => {
    await show();
    expect(screen.getByText("10 findings in 4 reviews.")).toBeInTheDocument();
    const rows = within(screen.getByText("Critical").closest("ul")!).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Critical0", "High1", "Medium2", "Low3", "Info4"]);
  });

  it("has every day as numbers, the newest first, and counts the quiet ones", async () => {
    await show();
    const table = screen.getByText("Every day in numbers").closest("details")!;
    const rows = within(table).getAllByRole("row", { hidden: true }).slice(1);
    expect(rows.map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ["2026-12-31", "7", "1", "1", "1", "0", "0", "0"],
      ["2026-12-29", "1", "1", "3", "1", "12", "1", "1,500"],
    ]);
    expect(table).toHaveTextContent("Nothing happened on 2 other days.");
  });
});

describe("when something can't be loaded", () => {
  it("shows the server's message, or a generic one, and tries again", async () => {
    analyticsGet.mockRejectedValueOnce(new ApiError("Organization not found", 404));
    const { unmount } = renderWithQuery(<AnalyticsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Organization not found");
    unmount();
    analyticsGet.mockRejectedValueOnce(new Error("internal detail"));
    renderWithQuery(<AnalyticsPage />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load analytics.");
    expect(alert).not.toHaveTextContent("internal detail");
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await recorder()).toBeInTheDocument();
  });

  it("still shows CI and reviews without the AI numbers, and never calls them zero", async () => {
    usageGet.mockRejectedValueOnce(new Error("internal detail"));
    renderWithQuery(<AnalyticsPage />);
    const alerts = await screen.findAllByRole("alert");
    expect(alerts[0]).toHaveTextContent("Couldn’t load the AI numbers.");
    expect(track("CI runs")).toHaveTextContent("80%");
    expect(track("Tokens")).not.toHaveTextContent("0");
    expect(within(screen.getByText("Every day in numbers").closest("details")!).getAllByText("–", { ignore: false }).length).toBeGreaterThan(0);
    await userEvent.click(within(alerts[0]).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(track("Tokens")).toHaveTextContent("1.5K"));
  });

  it("never shows one workspace's numbers in another", async () => {
    const { rerender } = await show();
    analyticsGet.mockReturnValue(new Promise(() => {}));
    currentOrg = { ...ORG, id: "org-2" };
    await userEvent.click(screen.getByRole("button", { name: "14 days" }));
    expect(rerender).toBeDefined();
    expect(screen.queryByRole("region", { name: "Day by day" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading analytics…");
  });
});
