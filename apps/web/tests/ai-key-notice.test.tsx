import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AiKeyNotice } from "@/components/shell/ai-key-notice";
import type { AiStatus, OrgWithRole } from "@/lib/api";
import { ORG, renderWithQuery } from "./helpers";

const status = vi.fn();
let pathname = "/code-reviews";
let org: OrgWithRole | null = ORG;

vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, aiApi: { ...actual.aiApi, status: (...a: unknown[]) => status(...a) } };
});
vi.mock("@/components/shell/workspace-provider", () => ({ useWorkspace: () => ({ org }) }));

const ai = (over: Partial<AiStatus> = {}): AiStatus => ({
  configured: false, provider: "gemini", model: null, fallbacks: [], own_keys: false, own_keys_available: true,
  embeddings_configured: false, missing: [], usage: { days: 30, requests: 0, errors: 0, input_tokens: 0, output_tokens: 0 },
  ...over,
});

beforeEach(() => {
  pathname = "/code-reviews";
  org = ORG;
  status.mockReset().mockResolvedValue(ai());
});

describe("<AiKeyNotice>", () => {
  it.each(["/dashboard", "/code-reviews", "/code-reviews/pr-1", "/ci-cd", "/assistant", "/search"])(
    "tells an admin on %s to add a key, with a link to the place",
    async (path) => {
      pathname = path;
      renderWithQuery(<AiKeyNotice />);
      expect(await screen.findByText(/no AI key yet/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Add a key" })).toHaveAttribute("href", "/integrations");
    },
  );

  it("sends a member to an admin instead of a page they can't use", async () => {
    org = { ...ORG, role: "member" };
    renderWithQuery(<AiKeyNotice />);
    expect(await screen.findByText(/Ask a workspace admin to add one/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([
    ["AI works", ai({ configured: true })],
    ["the server can't store keys, so nobody here can add one", ai({ own_keys_available: false })],
  ])("says nothing when %s", async (_why, answer) => {
    status.mockResolvedValue(answer);
    const { container } = renderWithQuery(<AiKeyNotice />);
    await waitFor(() => expect(status).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it("says nothing when the status can't be read", async () => {
    status.mockRejectedValue(new Error("down"));
    const { container } = renderWithQuery(<AiKeyNotice />);
    await waitFor(() => expect(status).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it.each(["/repositories", "/integrations", "/settings", "/code-reviews-archive"])(
    "doesn't ask on %s, which needs no AI or has its own message",
    (path) => {
      pathname = path;
      const { container } = renderWithQuery(<AiKeyNotice />);
      expect(container).toBeEmptyDOMElement();
      expect(status).not.toHaveBeenCalled();
    },
  );

  it("doesn't ask before there is a workspace", () => {
    org = null;
    renderWithQuery(<AiKeyNotice />);
    expect(status).not.toHaveBeenCalled();
  });
});
