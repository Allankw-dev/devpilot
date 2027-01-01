import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AiKeys, type Editing } from "@/components/integrations/ai-keys";
import { aiApi as realApi, ApiError, type AiKeys as Keys, type AiStatus } from "@/lib/api";
import { renderWithQuery } from "./helpers";

const { status, keys, saveKey, useKeyFirst, removeKey } = vi.hoisted(() => ({
  status: vi.fn(),
  keys: vi.fn(),
  saveKey: vi.fn(),
  useKeyFirst: vi.fn(),
  removeKey: vi.fn(),
}));

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, aiApi: { ...actual.aiApi, status, keys, saveKey, useKeyFirst, removeKey } };
});

function Panel({ isAdmin = true }: { isAdmin?: boolean }) {
  const [editing, setEditing] = useState<Editing>(null);
  return <AiKeys orgId="org-1" isAdmin={isAdmin} editing={editing} onEdit={setEditing} />;
}

const SAVED = "2026-12-13T08:00:00Z";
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
const keyList = (providers: string[] = [], over: Partial<Keys> = {}): Keys => ({
  available: true,
  providers: [
    { provider: "gemini", default_model: "gemini-default", embeddings: true },
    { provider: "anthropic", default_model: "claude-default", embeddings: false },
    { provider: "groq", default_model: null, embeddings: false },
    { provider: "openrouter", default_model: null, embeddings: false },
  ],
  keys: providers.map((provider) => ({ provider, model: `${provider}-model`, updated_at: SAVED })),
  ...over,
});

beforeEach(() => {
  status.mockReset().mockResolvedValue(aiStatus());
  keys.mockReset().mockResolvedValue(keyList());
  saveKey.mockReset().mockResolvedValue({ provider: "gemini", model: "gemini-default", note: null });
  useKeyFirst.mockReset().mockResolvedValue(undefined);
  removeKey.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

const section = () => screen.findByRole("region", { name: "AI keys" });

describe("<AiKeys> use", () => {
  it("shows everyone what the AI was used for, and members no keys", async () => {
    status.mockResolvedValue(aiStatus({ usage: { days: 30, requests: 278, errors: 12, input_tokens: 2460042, output_tokens: 187844 } }));
    renderWithQuery(<Panel isAdmin={false} />);
    expect(await screen.findByText("2,460,042")).toBeInTheDocument();
    expect(screen.getByText("12")).toHaveClass("text-danger");
    expect(screen.getByRole("link", { name: "Every day in Analytics" })).toHaveAttribute("href", "/analytics");
    expect(keys).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("says who runs the server what to set when it can't store keys", async () => {
    keys.mockResolvedValue(keyList([], { available: false }));
    renderWithQuery(<Panel />);
    expect(await screen.findByText("SECRETS_ENCRYPTION_KEY")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a key" })).not.toBeInTheDocument();
  });

  it("can try again when the keys can't be loaded", async () => {
    keys.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Add a key" })).toBeInTheDocument();
  });
});

describe("<AiKeys>", () => {
  it.each([
    [["gemini"], true],
    [[], false],
    [["gemini", "openrouter"], false],
  ])("suggests a second provider only when there is one key: %j", async (providers, shown) => {
    keys.mockResolvedValue(keyList(providers));
    renderWithQuery(<Panel />);
    await section();
    const hint = screen.queryByText(/can use up a free key’s day/);
    if (shown) expect(hint).toBeInTheDocument();
    else expect(hint).not.toBeInTheDocument();
  });

  it("adds a key: checks it, clears it from the page and says it was saved", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Add a key" }));
    expect(screen.getByLabelText("Provider")).toHaveFocus();
    const key = screen.getByLabelText("API key");
    expect(key).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Model")).toHaveValue("gemini-default");
    expect(screen.getByRole("button", { name: "Check and save" })).toBeDisabled();
    expect(screen.getByText(/Google may use what is sent/)).toBeInTheDocument();

    await user.type(key, "  AIza-secret ");
    await user.click(screen.getByRole("button", { name: "Check and save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Checked with Google Gemini and saved.");
    expect(saveKey).toHaveBeenCalledWith("token", "org-1", "gemini", { api_key: "AIza-secret", model: "gemini-default" });
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("AIza-secret");
    expect(status.mock.calls.length).toBeGreaterThan(1); // the line above is refreshed too
  });

  it("only offers providers without a key, with that provider's default model", async () => {
    const user = userEvent.setup();
    keys.mockResolvedValue(keyList(["gemini"]));
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Add a key" }));
    const provider = screen.getByLabelText("Provider");
    expect(within(provider).getAllByRole("option").map((o) => o.textContent)).toEqual(["Anthropic Claude", "Groq", "OpenRouter"]);
    expect(screen.getByLabelText("Model")).toHaveValue("claude-default");
    await user.selectOptions(provider, "groq");
    expect(screen.getByLabelText("Model")).toHaveValue("");
    expect(screen.queryByText(/Google may use what is sent/)).not.toBeInTheDocument();
  });

  it("shows why a key was refused and keeps the form", async () => {
    const user = userEvent.setup();
    saveKey.mockRejectedValue(new ApiError("The provider rejected this key. Nothing was saved.", 422));
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Add a key" }));
    await user.type(screen.getByLabelText("API key"), "AIza-wrong");
    await user.click(screen.getByRole("button", { name: "Check and save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("rejected this key");
    expect(screen.getByLabelText("API key")).toBeInTheDocument();
  });

  it("passes on the note when the key was saved without an answer", async () => {
    const user = userEvent.setup();
    saveKey.mockResolvedValue({ provider: "gemini", model: "m", note: "Saved, but the limit is reached." });
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Add a key" }));
    await user.type(screen.getByLabelText("API key"), "AIza-spent");
    await user.click(screen.getByRole("button", { name: "Check and save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved, but the limit is reached.");
  });

  it("lists keys in order and can put another one first", async () => {
    const user = userEvent.setup();
    keys.mockResolvedValue(keyList(["gemini", "anthropic"]));
    renderWithQuery(<Panel />);
    const [first, second] = within(await section()).getAllByRole("listitem");
    expect(first).toHaveTextContent(/^1Google Gemini.*gemini-model/);
    expect(second).toHaveTextContent(/^2Anthropic Claude/);
    expect(within(first).queryByRole("button", { name: /first/ })).not.toBeInTheDocument();
    keys.mockReturnValue(new Promise(() => {})); // the list is still on its way
    await user.click(screen.getByRole("button", { name: "Use Anthropic Claude first" }));
    await waitFor(() => expect(useKeyFirst).toHaveBeenCalledWith("token", "org-1", "anthropic"));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "AI keys" })).getAllByRole("listitem")[0]).toHaveTextContent(/^1Anthropic Claude/));
    expect(keys.mock.calls.length).toBeGreaterThan(1);
  });

  it("changes only the model when the key is left empty", async () => {
    const user = userEvent.setup();
    keys.mockResolvedValue(keyList(["gemini"]));
    renderWithQuery(<Panel />);
    await user.click(await screen.findByRole("button", { name: "Change Google Gemini" }));
    const model = screen.getByLabelText("Model");
    expect(model).toHaveValue("gemini-model");
    await user.clear(model);
    await user.type(model, "gemini-new");
    await user.click(screen.getByRole("button", { name: "Check and save" }));
    await waitFor(() => expect(saveKey).toHaveBeenCalledWith("token", "org-1", "gemini", { model: "gemini-new" }));
  });

  it("asks before removing a key", async () => {
    const user = userEvent.setup();
    keys.mockResolvedValue(keyList(["gemini"]));
    renderWithQuery(<Panel />);
    const button = await screen.findByRole("button", { name: "Remove Google Gemini" });
    await user.click(button);
    expect(screen.getByRole("group", { name: /the only one/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep it" }));
    expect(removeKey).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove Google Gemini" }));
    await user.click(screen.getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(removeKey).toHaveBeenCalledWith("token", "org-1", "gemini"));
  });

  it("says that searching code needs a Gemini key when there is none", async () => {
    keys.mockResolvedValue(keyList(["anthropic"]));
    renderWithQuery(<Panel />);
    expect(await screen.findByText(/also need a Google Gemini key/)).toBeInTheDocument();
  });
});

describe("API errors", () => {
  it("shows why the API can't accept a field instead of only a number", async () => {
    const reply = (detail: unknown) =>
      vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ detail }), { status: 422 }));
    reply([{ loc: ["body", "api_key"], msg: "Value error, This doesn't look like an API key" }]);
    await expect(realApi.usage("t", "o", 7)).rejects.toThrow(/^This doesn't look like an API key$/);
    reply([]);
    await expect(realApi.usage("t", "o", 7)).rejects.toThrow("Request failed (422)");
  });
});
