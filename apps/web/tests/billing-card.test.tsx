import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BillingCard } from "@/components/settings/billing-card";
import { ApiError, type Billing, type Role } from "@/lib/api";
import { ME, ORG, renderWithQuery } from "./helpers";

const get = vi.fn();
const checkout = vi.fn();
const changePlan = vi.fn();
const portal = vi.fn();
const open = vi.fn();
const loadPaddle = vi.fn();
let role: Role = "owner";

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: ME, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));
vi.mock("@/lib/paddle", () => ({ loadPaddle: (...a: unknown[]) => loadPaddle(...a) }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    billingApi: {
      get: (...a: unknown[]) => get(...a),
      checkout: (...a: unknown[]) => checkout(...a),
      changePlan: (...a: unknown[]) => changePlan(...a),
      portal: (...a: unknown[]) => portal(...a),
    },
  };
});

const LIMITS = {
  free: { members: 3, repos: 1, daily_tokens: 100000, daily_requests: 30 },
  starter: { members: 5, repos: 5, daily_tokens: 300000, daily_requests: 300 },
  team: { members: 15, repos: 25, daily_tokens: 1000000, daily_requests: 1500 },
};

function billing(over: Partial<Billing> = {}): Billing {
  return {
    enabled: true,
    plan: "free",
    status: null,
    interval: null,
    renews_at: null,
    cancel_at: null,
    limits: LIMITS.free,
    usage: { members: 3, repos: 0, tokens_today: 1234, requests_today: 2 },
    plans: [
      { name: "free", price_label: "Free", limits: LIMITS.free, available: true },
      { name: "starter", price_label: "$29 a month, or $290 a year", limits: LIMITS.starter, available: true },
      { name: "team", price_label: "$99 a month, or $990 a year", limits: LIMITS.team, available: true },
    ],
    checkout: { environment: "sandbox", client_token: "test_tok" },
    can_manage: true,
    ...over,
  };
}

beforeEach(() => {
  role = "owner";
  get.mockReset().mockResolvedValue(billing());
  checkout.mockReset().mockResolvedValue({ transaction_id: "txn_1" });
  changePlan.mockReset().mockResolvedValue({ status: "requested" });
  portal.mockReset().mockResolvedValue({ url: "https://customer-portal.paddle.com/cpl_1" });
  open.mockReset();
  loadPaddle.mockReset().mockResolvedValue({ Checkout: { open } });
  vi.spyOn(window, "open").mockImplementation(() => null);
});

describe("<BillingCard>", () => {
  it("shows nothing when billing is off on the server", async () => {
    get.mockResolvedValue(billing({ enabled: false, limits: null }));
    const { container } = renderWithQuery(<BillingCard />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("shows the plan, what has been used and the plans to choose from", async () => {
    renderWithQuery(<BillingCard />);
    expect(await screen.findByText("Free plan")).toBeInTheDocument();
    expect(screen.getByText("3 of 3")).toHaveClass("text-danger"); // the member limit is reached
    expect(screen.getByText("1,234 of 100,000")).toBeInTheDocument();
    expect(screen.getByText("$99 a month, or $990 a year")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Upgrade" })).toHaveLength(2);
  });

  it("opens Paddle's checkout for a transaction the server created", async () => {
    const user = userEvent.setup();
    renderWithQuery(<BillingCard />);
    await user.click(await screen.findByRole("button", { name: "Yearly" }));
    await user.click(screen.getAllByRole("button", { name: "Upgrade" })[1]);
    await waitFor(() => expect(open).toHaveBeenCalledWith({ transactionId: "txn_1" }));
    expect(checkout).toHaveBeenCalledWith("token", "org-1", "team", "year");
    expect(loadPaddle).toHaveBeenCalledWith("sandbox", "test_tok", expect.any(Function));
  });

  it("only lets admins and owners change the plan", async () => {
    role = "member";
    get.mockResolvedValue(billing({ can_manage: false }));
    renderWithQuery(<BillingCard />);
    expect(await screen.findByText(/Only admins and owners/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Upgrade" })).not.toBeInTheDocument();
  });

  it("switches a subscribed workspace's plan instead of checking out again", async () => {
    get.mockResolvedValue(
      billing({ plan: "starter", status: "active", interval: "month", renews_at: "2027-01-01T00:00:00Z", limits: LIMITS.starter }),
    );
    const user = userEvent.setup();
    renderWithQuery(<BillingCard />);
    expect(await screen.findByText(/Renews monthly/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Upgrade" })); // Team
    await waitFor(() => expect(changePlan).toHaveBeenCalledWith("token", "org-1", "team", "month"));
    expect(checkout).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("updates in a few seconds");
  });

  it("opens Paddle's portal to manage payment and cancel", async () => {
    get.mockResolvedValue(billing({ plan: "team", status: "active", limits: LIMITS.team }));
    const user = userEvent.setup();
    renderWithQuery(<BillingCard />);
    await user.click(await screen.findByRole("button", { name: "Manage billing" }));
    await waitFor(() =>
      expect(window.open).toHaveBeenCalledWith("https://customer-portal.paddle.com/cpl_1", "_blank", "noopener,noreferrer"),
    );
  });

  it("says when a payment failed and blocks plan changes until it is fixed", async () => {
    get.mockResolvedValue(billing({ plan: "starter", status: "past_due", limits: LIMITS.starter }));
    renderWithQuery(<BillingCard />);
    expect(await screen.findByText(/Payment failed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upgrade" })).toBeDisabled();
  });

  it("shows the server's message when a checkout can't start", async () => {
    checkout.mockRejectedValue(new ApiError("The payment provider could not complete that.", 502));
    const user = userEvent.setup();
    renderWithQuery(<BillingCard />);
    await user.click((await screen.findAllByRole("button", { name: "Upgrade" }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("payment provider could not complete");
    expect(open).not.toHaveBeenCalled();
  });
});
