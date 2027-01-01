import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { IntegrationsPage } from "@/components/integrations/integrations-page";
import type { Role } from "@/lib/api";
import { installation, ORG, renderWithQuery } from "./helpers";

let role: Role = "owner";
let hasOrg = true;

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: hasOrg ? { ...ORG, role } : null, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: { ...actual.api, health: async () => ({ status: "ok", database: "ok", redis: "ok" }) },
    orgApi: { ...actual.orgApi, githubStatus: async () => ({ configured: true, missing: [], installations: [installation()] }) },
    aiApi: {
      ...actual.aiApi,
      status: async () => ({ configured: false, provider: null, model: null, fallbacks: [], own_keys: false, own_keys_available: true, embeddings_configured: false, missing: [], usage: { days: 30, requests: 0, errors: 0, input_tokens: 0, output_tokens: 0 } }),
      keys: async () => ({ available: true, providers: [{ provider: "gemini", default_model: "gemini-default", embeddings: true }], keys: [] }),
    },
  };
});

beforeEach(() => {
  role = "owner";
  hasOrg = true;
});

describe("<IntegrationsPage>", () => {
  it("asks you to create a workspace first when you have none", () => {
    hasOrg = false;
    renderWithQuery(<IntegrationsPage />);
    expect(screen.getByRole("link", { name: "Create a workspace" })).toHaveAttribute("href", "/dashboard");
  });

  it("says what it may read and the one thing it may write, and that secrets are never shown", () => {
    renderWithQuery(<IntegrationsPage />);
    expect(screen.getByRole("list", { name: "DevPilot may read" }).children).toHaveLength(5);
    expect(screen.getByText("Actions: read")).toBeInTheDocument();
    expect(screen.getByText("Pull requests: write")).toBeInTheDocument();
    expect(screen.getByText(/a person confirms each comment/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "CI/CD page" })).toHaveAttribute("href", "/ci-cd");
    expect(screen.getByText(/Secret values are never shown here/)).toBeInTheDocument();
  });

  it("opens the form for a key from the empty end of the cable, ready to type in", async () => {
    const user = userEvent.setup();
    renderWithQuery(<IntegrationsPage />);
    await user.click(await screen.findByRole("button", { name: "Add an AI key" }));
    expect(await screen.findByLabelText("Provider")).toHaveFocus();
    expect(screen.getByLabelText("API key")).toBeInTheDocument();
  });

  it.each<Role>(["member", "viewer"])("lets a %s look, and change nothing", async (who) => {
    role = who;
    renderWithQuery(<IntegrationsPage />);
    expect(await screen.findByText("acme-inc")).toBeInTheDocument();
    expect(await screen.findByText(/No AI key yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
