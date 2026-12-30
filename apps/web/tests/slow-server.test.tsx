import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InviteAccept } from "@/components/invite-accept";
import { WorkspaceProvider } from "@/components/shell/workspace-provider";
import { SystemStatus } from "@/components/system-status";
import { api, ApiError, authedApi } from "@/lib/api";
import { saveInviteToken } from "@/lib/invite-token";
import { ME, renderWithQuery } from "./helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));

const NOTE = /the server may still be starting/;
let answer: (response: Response) => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("while a sleeping server starts", () => {
  it("explains the wait only once it is unusually long, and goes away when the server answers", async () => {
    renderWithQuery(<WorkspaceProvider>the page</WorkspaceProvider>);
    await wait(4_000);
    expect(screen.getByText("Loading your workspace…")).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();

    await wait(2_000);
    expect(screen.getByRole("status")).toHaveTextContent(NOTE);

    answer(Response.json(ME));
    await wait(0);
    expect(screen.getByText("the page")).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it("explains it to someone opening an invitation, who has never seen the app", async () => {
    saveInviteToken("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd");
    render(<InviteAccept />);
    await wait(6_000);
    expect(screen.getByRole("status")).toHaveTextContent(NOTE);
  });
});

describe("when the server doesn't answer", () => {
  beforeEach(() => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("Failed to fetch"));
  });

  it("says so in words, not in the browser's own", async () => {
    await expect(authedApi.me("token")).rejects.toThrow(/^No answer from the server\./);
    await expect(api.health()).rejects.toThrow(/^No answer from the server\./);
  });

  it("isn't taken for an answer from the API, so an invitation can still be tried again", async () => {
    expect(await authedApi.me("token").catch((e) => e)).not.toBeInstanceOf(ApiError);
    saveInviteToken("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd");
    render(<InviteAccept />);
    await wait(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/^No answer from the server\./);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("doesn't tell a guest to start the API themselves", async () => {
    renderWithQuery(<SystemStatus />);
    await wait(0);
    expect(screen.getByRole("alert")).toHaveTextContent(/It may be starting up/);
    expect(screen.queryByText(/README/)).not.toBeInTheDocument();
  });
});
