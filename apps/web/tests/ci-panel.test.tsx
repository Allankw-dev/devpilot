import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RunStanding } from "@/components/ci-cd/run-standing";
import { CiPanel } from "@/components/ci-panel";
import type { CiAnalysis } from "@/lib/api";
import { renderWithQuery, run } from "./helpers";

const get = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, ciApi: { ...actual.ciApi, get: (...a: unknown[]) => get(...a) } };
});

const analysis = (over: Partial<CiAnalysis> = {}): CiAnalysis => ({
  id: "a1", run_id: "run-1", status: "ready", summary: "One test failed.", category: "test_failure", confidence: "high",
  likely_cause: "The discount is subtracted **after** rounding.", suggested_fix: "Round once.",
  failed_steps: [{ job: "unit tests", step: "npm test" }], evidence: [{ job: "unit tests", quote: "expected 41.98 <b>to equal</b> 41.96" }],
  notes: "Read the logs of 1 of 1 failed jobs.", head_sha: null, model: "m", jobs_total: 1, jobs_analyzed: 1, input_tokens: 1, output_tokens: 1,
  queued_at: null, finished_at: null, error: null, stale: false, ...over,
});
const show = (data: CiAnalysis | null) => {
  get.mockResolvedValue(data);
  return renderWithQuery(<CiPanel orgId="org-1" run={run()} />);
};

beforeEach(() => get.mockReset());

describe("<CiPanel>", () => {
  it("puts the likely cause first, with the log lines it rests on as text", async () => {
    show(analysis());
    const cause = within(await screen.findByRole("article", { name: "Likely cause" }));
    expect(cause.getByText("after")).toBeInTheDocument();
    expect(cause.getByText("expected 41.98 <b>to equal</b> 41.96")).toBeInTheDocument();
    expect(cause.getByText("From the logs (checked against them)")).toBeInTheDocument();
    expect(screen.getByText("Round once.")).toBeInTheDocument();
    expect(screen.getByText("unit tests", { selector: "span" })).toHaveTextContent("unit tests: npm test");
    expect(screen.getByText(/Nothing is posted to GitHub and nothing is re-run/)).toBeInTheDocument();
  });

  it("doesn't invent a cause, a fix or evidence", async () => {
    show(analysis({ likely_cause: null, suggested_fix: null, failed_steps: [], evidence: [] }));
    expect(await screen.findByText("The analysis names no cause.")).toBeInTheDocument();
    expect(screen.queryByText(/From the logs/)).not.toBeInTheDocument();
    expect(screen.queryByText("Suggested fix")).not.toBeInTheDocument();
    expect(screen.queryByText("Failed steps")).not.toBeInTheDocument();
  });

  it.each([
    [analysis({ status: "queued" }), "Queued… waiting to start."],
    [analysis({ status: "running" }), "Reading the logs…"],
    [analysis({ status: "cancelled" }), "This analysis was cancelled."],
    [analysis({ status: "failed", error: "No logs left." }), "The analysis failed: No logs left."],
    [analysis({ stale: true }), /Analyze it again to read the new logs/],
    [null, "No analysis yet."],
  ])("says where the analysis stands", async (data, text) => {
    show(data);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("can load an analysis again that didn't arrive", async () => {
    get.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(analysis());
    renderWithQuery(<CiPanel orgId="org-1" run={run()} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("One test failed.")).toBeInTheDocument();
  });
});

describe("<RunStanding>", () => {
  it.each([
    [run({ conclusion: "failure" }), "Failed"],
    [run({ conclusion: "timed_out" }), "Timed out"],
    [run({ conclusion: "success" }), "Passed"],
    [run({ conclusion: "stale" }), "Stale"], // a word GitHub may add
    [run({ conclusion: null, status: "in_progress" }), "In progress"],
    [run({ conclusion: null, status: null }), "Unknown"],
  ])("says in plain words how the run ended", (row, word) => {
    render(<RunStanding run={row} />);
    expect(screen.getByText(word)).toBeInTheDocument();
    expect(screen.queryByText("Kind of failure")).not.toBeInTheDocument(); // nobody analyzed it
  });

  it("adds what a finished analysis says", () => {
    const done = { id: "a1", status: "ready" as const, category: "dependency" as const, confidence: "medium" as const, finished_at: null, stale: false, error: null };
    render(<RunStanding run={run({ analysis: done, event: "pull_request" })} />);
    expect(screen.getByText("Dependencies")).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
    expect(screen.getByText("pull request")).toBeInTheDocument();
  });
});
