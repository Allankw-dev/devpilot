import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Wiring } from "@/components/integrations/wiring";
import { api, type AiKeys, type AiStatus } from "@/lib/api";
import { installation, renderWithQuery } from "./helpers";

const status = vi.fn();
const installUrl = vi.fn();
const sync = vi.fn();
const disconnect = vi.fn();
const ai = vi.fn();
const keys = vi.fn();
const test = vi.fn();
const addKey = vi.fn();

const Side = ({ isAdmin = true }: { isAdmin?: boolean }) => <Wiring orgId="org-1" isAdmin={isAdmin} onAddKey={addKey} />;
/** Whether each cable on one side is plugged in, and what runs along it. Every row has one, and a narrow screen has one for all. */
const cables = (side: string) =>
  [...screen.getByRole("region", { name: side }).querySelectorAll<HTMLElement>("li .cable")].map((c) => [c.dataset.plugged, c.dataset.flow]);

const aiStatus = (over: Partial<AiStatus> = {}): AiStatus => ({
  configured: true,
  provider: "gemini",
  model: "gemini-x",
  fallbacks: [],
  own_keys: true,
  own_keys_available: true,
  embeddings_configured: true,
  missing: [],
  usage: { days: 30, requests: 1, errors: 0, input_tokens: 1, output_tokens: 1 },
  ...over,
});
const keyList = (...providers: string[]): AiKeys => ({
  available: true,
  providers: [],
  keys: providers.map((provider) => ({ provider, model: `${provider}-model`, updated_at: "2026-12-13T08:00:00Z" })),
});

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    aiApi: { ...actual.aiApi, status: (...a: unknown[]) => ai(...a), keys: (...a: unknown[]) => keys(...a), test: (...a: unknown[]) => test(...a) },
    orgApi: {
      ...actual.orgApi,
      githubStatus: (...a: unknown[]) => status(...a),
      installUrl: (...a: unknown[]) => installUrl(...a),
      sync: (...a: unknown[]) => sync(...a),
      disconnect: (...a: unknown[]) => disconnect(...a),
    },
  };
});

beforeEach(() => {
  status.mockReset();
  installUrl.mockReset();
  sync.mockReset().mockResolvedValue({});
  disconnect.mockReset().mockResolvedValue({});
  ai.mockReset().mockResolvedValue(aiStatus());
  keys.mockReset().mockResolvedValue(keyList("gemini"));
  test.mockReset();
  addKey.mockReset();
  vi.spyOn(api, "health").mockResolvedValue({ status: "ok", product: "DevPilot AI", environment: "test", database: "ok", redis: "ok" });
});
afterEach(() => vi.restoreAllMocks());

describe("<Wiring>, GitHub", () => {
  it("says what is missing when GitHub isn't set up on the server", async () => {
    status.mockResolvedValue({ configured: false, missing: ["GITHUB_APP_ID", "GITHUB_PRIVATE_KEY"], installations: [] });
    renderWithQuery(<Side />);
    expect(await screen.findByText(/GitHub isn’t set up on the server yet/)).toBeInTheDocument();
    expect(screen.getByText("GITHUB_APP_ID, GITHUB_PRIVATE_KEY")).toBeInTheDocument(); // names only, never values
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).not.toBeInTheDocument();
  });

  it("lets an admin connect GitHub when nothing is connected", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [] });
    installUrl.mockResolvedValue({ url: "https://github.com/apps/devpilot/installations/new" });
    const assign = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, assign } as unknown as Location);
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Connect GitHub" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://github.com/apps/devpilot/installations/new"));
    expect(installUrl).toHaveBeenCalledWith("token", "org-1");
  });

  it("tells non-admins to ask an admin instead of offering to connect", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [] });
    renderWithQuery(<Side isAdmin={false} />);
    expect(await screen.findByText(/An admin of this workspace needs to connect GitHub/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect GitHub" })).not.toBeInTheDocument();
  });

  it("shows each connection with its sync state", async () => {
    status.mockResolvedValue({
      configured: true, missing: [],
      installations: [
        installation(),
        installation({ id: "inst-2", account_login: "paused-org", suspended: true }),
        installation({ id: "inst-3", account_login: "busy-org", sync_status: "running" }),
        installation({ id: "inst-4", account_login: "bad-org", sync_error: "GitHub rate limit reached." }),
      ],
    });
    renderWithQuery(<Side />);
    expect(await screen.findByText("acme-inc")).toBeInTheDocument();
    expect(screen.getByText("Suspended on GitHub")).toBeInTheDocument();
    expect(screen.getByText("Syncing…")).toBeInTheDocument();
    expect(screen.getByText("GitHub rate limit reached.")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: /^Sync .* now$/ });
    expect(buttons[1]).toBeDisabled(); // suspended
    expect(buttons[2]).toBeDisabled(); // already syncing
    expect(buttons[0]).toBeEnabled();
    expect(cables("GitHub")).toEqual([["true", undefined], ["false", undefined], ["true", "out"], ["true", undefined]]);
  });

  it("syncs a connection on request", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [installation()] });
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Sync acme-inc now" }));
    await waitFor(() => expect(sync).toHaveBeenCalledWith("token", "org-1", "inst-1"));
  });

  it("asks before disconnecting, and does nothing if you cancel", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [installation()] });
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Disconnect acme-inc" }));
    expect(screen.getByRole("group", { name: /synced data is removed/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(disconnect).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Disconnect acme-inc" }));
    await user.click(screen.getByRole("button", { name: "Disconnect account" }));
    await waitFor(() => expect(disconnect).toHaveBeenCalledWith("token", "org-1", "inst-1"));
  });

  it("gives non-admins no way to sync or disconnect", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [installation()] });
    renderWithQuery(<Side isAdmin={false} />);
    expect(await screen.findByText("acme-inc")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sync acme-inc now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Disconnect/ })).not.toBeInTheDocument();
  });

  it("shows errors from sync and from loading", async () => {
    status.mockResolvedValue({ configured: true, missing: [], installations: [installation()] });
    sync.mockRejectedValue(new Error("A sync is already running"));
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Sync acme-inc now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A sync is already running");
  });

  it("shows a load error", async () => {
    status.mockRejectedValue(new Error("boom"));
    renderWithQuery(<Side />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load GitHub status.");
    status.mockResolvedValue({ configured: true, missing: [], installations: [installation()] });
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("acme-inc")).toBeInTheDocument();
  });
});

describe("<Wiring>, AI", () => {
  beforeEach(() => void status.mockResolvedValue({ configured: true, missing: [], installations: [] }));
  const side = () => screen.getByRole("region", { name: "AI" });

  it("shows who answers first and who steps in, with their models for an admin", async () => {
    ai.mockResolvedValue(aiStatus({ fallbacks: ["groq"] }));
    keys.mockResolvedValue(keyList("gemini", "groq"));
    renderWithQuery(<Side />);
    expect(await screen.findByText("groq-model")).toBeInTheDocument();
    const [first, second] = within(side()).getAllByRole("listitem");
    expect(first).toHaveTextContent(/Google Gemini.*gemini-model.*Answers first/);
    expect(second).toHaveTextContent(/Groq.*Steps in when it can’t/);
    expect(screen.getByText("Workspace’s own keys")).toBeInTheDocument();
  });

  it("shows a member the same, without asking for the list of keys", async () => {
    ai.mockResolvedValue(aiStatus({ fallbacks: ["anthropic"], own_keys: false }));
    renderWithQuery(<Side isAdmin={false} />);
    expect(await screen.findByText("Anthropic Claude")).toBeInTheDocument();
    expect(screen.getByText("The server’s key")).toBeInTheDocument();
    expect(keys).not.toHaveBeenCalled();
    expect(within(side()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("sends a test along the cable and shows the answer coming back", async () => {
    let reply: (answer: unknown) => void = () => {};
    test.mockReturnValue(new Promise((r) => (reply = r)));
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Test AI connection" }));
    await waitFor(() => expect(cables("AI")).toEqual([["true", "out"]]));
    reply({ ok: true, provider: "gemini", model: "m", latency_ms: 812, input_tokens: 9, output_tokens: 3, reply: "ok" });
    expect(await screen.findByText("Replied in 812 ms (12 tokens).")).toBeInTheDocument();
    expect(cables("AI")).toEqual([["true", "back"]]);
  });

  it("shows the answer at the provider that gave it, when the first one couldn't", async () => {
    keys.mockResolvedValue(keyList("gemini", "groq"));
    test.mockResolvedValue({ ok: true, provider: "groq", model: "m", latency_ms: 90, input_tokens: 1, output_tokens: 1, reply: "ok" });
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Test AI connection" }));
    const answer = await screen.findByText(/Replied in 90 ms/);
    expect(answer.closest("li")).toHaveTextContent("Groq");
    expect(cables("AI")).toEqual([["true", undefined], ["true", "back"]]);
  });

  it("says why a test failed", async () => {
    test.mockRejectedValue(new Error("The provider rejected the key."));
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Test AI connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The provider rejected the key.");
  });

  it("leaves the cable hanging when there is no key, with the way to add one", async () => {
    ai.mockResolvedValue(aiStatus({ configured: false, own_keys: false, provider: null }));
    keys.mockResolvedValue(keyList());
    const user = userEvent.setup();
    renderWithQuery(<Side />);
    await user.click(await screen.findByRole("button", { name: "Add an AI key" }));
    expect(addKey).toHaveBeenCalled();
    expect(cables("AI")).toEqual([["false", undefined]]);
  });

  it("tells a member to ask an admin when there is no key", async () => {
    ai.mockResolvedValue(aiStatus({ configured: false, own_keys: false, provider: null }));
    renderWithQuery(<Side isAdmin={false} />);
    expect(await screen.findByText(/No AI key yet/)).toHaveTextContent("An admin can add one here.");
    expect(within(side()).queryByRole("button")).not.toBeInTheDocument();
  });

  it("names the missing server settings when the server can't store keys", async () => {
    ai.mockResolvedValue(aiStatus({ configured: false, own_keys: false, own_keys_available: false, provider: null, missing: ["GEMINI_API_KEY"] }));
    keys.mockResolvedValue({ ...keyList(), available: false });
    renderWithQuery(<Side />);
    expect(await screen.findByText("GEMINI_API_KEY")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add an AI key" })).not.toBeInTheDocument();
  });
});

describe("<Wiring>, services", () => {
  beforeEach(() => void status.mockResolvedValue({ configured: true, missing: [], installations: [] }));

  it("says what the server can reach, each in words", async () => {
    vi.spyOn(api, "health").mockResolvedValue({ status: "degraded", product: "DevPilot AI", environment: "test", database: "ok", redis: "down" });
    renderWithQuery(<Side />);
    const services = screen.getByRole("region", { name: "Services" });
    await waitFor(() => expect(within(services).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["APIConnected", "DatabaseConnected", "RedisUnreachable"]));
  });

  it("offers to try again when the server doesn't answer", async () => {
    vi.spyOn(api, "health").mockRejectedValue(new Error("down"));
    renderWithQuery(<Side />);
    expect(await screen.findByText(/Can’t reach the server/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
