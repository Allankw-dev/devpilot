import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { matching } from "@/components/settings/delete-workspace";
import { SettingsPage } from "@/components/settings/settings-page";
import { ApiError, type AccountDeletion, type Role } from "@/lib/api";
import { ME, ORG, renderWithQuery } from "./helpers";

const rename = vi.fn();
const removeWorkspace = vi.fn();
const push = vi.fn();
const deletion = vi.fn();
const removeAccount = vi.fn();
const signOut = vi.fn();
const select = vi.fn();
let role: Role = "owner";
let hasOrg = true;
let saved = ORG.name;

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut } }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: ME, orgs: [], org: hasOrg ? { ...ORG, name: saved, role } : null, select }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    accountApi: { deletion: (...a: unknown[]) => deletion(...a), remove: (...a: unknown[]) => removeAccount(...a) },
    workspaceApi: { rename: (...a: unknown[]) => rename(...a), remove: (...a: unknown[]) => removeWorkspace(...a) },
    billingApi: { get: async () => ({ enabled: false }) }, // tested in plan.test.tsx
  };
});

const AHEAD: AccountDeletion = { available: true, deletes: [{ id: "org-1", name: "Acme" }], leaves: [{ id: "org-2", name: "Shared" }], blocked: [] };

beforeEach(() => {
  role = "owner";
  hasOrg = true;
  saved = ORG.name;
  document.documentElement.classList.remove("dark");
  rename.mockReset().mockResolvedValue({ ...ORG, name: "Acme Labs" });
  removeWorkspace.mockReset().mockResolvedValue(undefined);
  push.mockReset();
  select.mockReset();
  signOut.mockReset().mockResolvedValue({ error: null });
  deletion.mockReset().mockResolvedValue(AHEAD);
  removeAccount.mockReset().mockResolvedValue(undefined);
});

describe("matching", () => {
  const upTo = (name: string, typed: string) => matching(Array.from(name), Array.from(typed));
  it("counts the letters that are right from the start", () => {
    expect(upTo("Acme", "")).toBe(0);
    expect(upTo("Acme", "Acx")).toBe(2);
    expect(upTo("Acme", "xcme")).toBe(0);
    expect(upTo("Acme", "Acme and more")).toBe(4);
    expect(upTo("🚀 Ada", "🚀 ")).toBe(2); // one sign, not its halves
  });
});

describe("<SettingsPage>", () => {
  it("shows your profile as read-only", () => {
    renderWithQuery(<SettingsPage />);
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText(/come from your sign-in provider/)).toBeInTheDocument();
  });

  it("switches and remembers the theme", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    const dark = screen.getByRole("radio", { name: "Dark" });
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    await user.click(dark);
    expect(dark).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("devpilot-theme")).toBe("dark");
  });

  it("changes the theme with the arrow keys, as radio buttons do", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    const [light, dark] = [screen.getByRole("radio", { name: "Light" }), screen.getByRole("radio", { name: "Dark" })];
    expect(dark).toHaveAttribute("tabindex", "-1"); // one stop for the tab key
    light.focus();
    await user.keyboard("{ArrowRight}");
    expect(dark).toHaveFocus();
    expect(dark).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowRight}");
    expect(light).toHaveAttribute("aria-checked", "true");
  });

  it("shows the new name where people will see it, while it is typed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    const invitation = screen.getByText("In invitations").nextElementSibling;
    expect(invitation).toHaveTextContent("Ada Lovelace invited you to Acme on");
    const input = screen.getByLabelText("Workspace name");
    await user.clear(input);
    expect(invitation).toHaveTextContent("invited you to Acme on"); // nothing typed: still the saved one
    await user.type(input, "Zenith");
    expect(invitation).toHaveTextContent("invited you to Zenith on");
    await user.click(screen.getByRole("button", { name: "Keep “Acme”" }));
    expect(input).toHaveValue("Acme");
    expect(invitation).toHaveTextContent("invited you to Acme on");
    expect(rename).not.toHaveBeenCalled();
  });

  it("still says Saved once the new name has come back", async () => {
    rename.mockImplementation(async (_t, _o, name: string) => ({ ...ORG, name: (saved = name) }));
    const user = userEvent.setup();
    const client = new QueryClient();
    const page = () => (
      <QueryClientProvider client={client}>
        <SettingsPage />
      </QueryClientProvider>
    );
    const { rerender } = render(page());
    await user.type(screen.getByLabelText("Workspace name"), " Labs{Enter}");
    await waitFor(() => expect(rename).toHaveBeenCalled());
    rerender(page()); // the provider hands down the new name
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace name")).toHaveValue("Acme Labs");
  });

  it("lets an admin rename the workspace, but only when the name really changed", async () => {
    role = "admin";
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    const input = screen.getByLabelText("Workspace name");
    await user.clear(input);
    await user.type(input, "A");
    expect(save).toBeDisabled(); // too short
    await user.clear(input);
    await user.type(input, "Acme Labs");
    await user.click(save);
    await waitFor(() => expect(rename).toHaveBeenCalledWith("token", "org-1", "Acme Labs"));
  });

  it("shows why a rename failed", async () => {
    rename.mockRejectedValue(new ApiError("Requires admin role", 403));
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    const input = screen.getByLabelText("Workspace name");
    await user.clear(input);
    await user.type(input, "New name");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Requires admin role");
  });

  it("is read-only for members, who also see no danger zone", () => {
    role = "member";
    renderWithQuery(<SettingsPage />);
    expect(screen.getByRole("heading", { name: "Acme" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Workspace name")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.getByText(/Only admins and owners can rename/)).toBeInTheDocument();
    expect(screen.queryByText("Delete this workspace")).not.toBeInTheDocument();
  });

  it("hides the danger zone from admins; only owners can delete", () => {
    role = "admin";
    renderWithQuery(<SettingsPage />);
    expect(screen.queryByText("Delete this workspace")).not.toBeInTheDocument();
  });

  it("makes an owner type the workspace name before it will delete", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(screen.getByRole("button", { name: "Delete workspace…" }));
    const button = screen.getByRole("button", { name: "Delete workspace" });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(/Type/), "acme"); // wrong case
    expect(button).toBeDisabled();
    expect(removeWorkspace).not.toHaveBeenCalled();
    await user.clear(screen.getByLabelText(/Type/));
    await user.type(screen.getByLabelText(/Type/), "Acme");
    expect(button).toBeEnabled();
    await user.click(button);
    await waitFor(() => expect(removeWorkspace).toHaveBeenCalledWith("token", "org-1"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
  });

  it("takes the question back with Escape, and forgets what was typed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(screen.getByRole("button", { name: "Delete workspace…" }));
    const field = screen.getByLabelText("Type Acme to confirm");
    expect(field).toHaveFocus();
    await user.type(field, "Acm");
    expect(within(field.closest("form")!).getAllByText(/^[Acm]$/).map((l) => l.className.includes("text-danger"))).toEqual([true, true, true]);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete workspace…" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Delete workspace…" }));
    expect(screen.getByLabelText(/Type/)).toHaveValue("");
  });

  it("shows an error instead of leaving the page when deleting fails", async () => {
    removeWorkspace.mockRejectedValue(new ApiError("Requires owner role", 403));
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(screen.getByRole("button", { name: "Delete workspace…" }));
    await user.type(screen.getByLabelText(/Type/), "Acme");
    await user.click(screen.getByRole("button", { name: "Delete workspace" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Requires owner role");
    expect(push).not.toHaveBeenCalled();
  });

  it("still shows your account when you have no workspace", () => {
    hasOrg = false;
    renderWithQuery(<SettingsPage />);
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText(/Create a workspace on the dashboard/)).toBeInTheDocument();
    expect(screen.queryByText("Delete this workspace")).not.toBeInTheDocument();
  });
});

describe("deleting the account", () => {
  const open = async () => {
    const user = userEvent.setup();
    renderWithQuery(<SettingsPage />);
    await user.click(screen.getByRole("button", { name: "Delete account…" }));
    return user;
  };

  it("says what goes and what stays before asking for the address, and asks the server only then", async () => {
    renderWithQuery(<SettingsPage />);
    expect(deletion).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
    const field = await screen.findByLabelText("Type ada@example.com to confirm");
    expect(field).toHaveFocus();
    const form = field.closest("form")!;
    expect(form).toHaveTextContent(/Deleted with your account, because nobody else is in it:\s*Acme/);
    expect(form).toHaveTextContent(/without your name and address:\s*Shared/);
    expect(within(form).getByRole("button", { name: "Delete my account" })).toBeDisabled();
  });

  it("deletes once the address is typed, signs out here, and leaves the page", async () => {
    const replace = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({ ...window.location, replace } as unknown as Location);
    const user = await open();
    await user.type(await screen.findByLabelText(/Type ada@/), "ADA@example.com");
    await user.click(screen.getByRole("button", { name: "Delete my account" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?deleted=1"));
    expect(removeAccount).toHaveBeenCalledWith("token", "ADA@example.com");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    vi.restoreAllMocks();
  });

  it("stays, and says why, when nothing was deleted", async () => {
    removeAccount.mockRejectedValue(new ApiError("The sign-in service didn't answer. Nothing was deleted; try again in a minute.", 502));
    const user = await open();
    await user.type(await screen.findByLabelText(/Type ada@/), "ada@example.com{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was deleted");
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeEnabled(); // to try again
  });

  it("leads to the workspace that has to be handed over first", async () => {
    deletion.mockResolvedValue({ ...AHEAD, blocked: [{ id: "org-3", name: "Team North", reason: "only_owner" }] });
    const user = await open();
    expect(await screen.findByText(/you are its only owner/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete my account" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open its team: Team North" }));
    expect(select).toHaveBeenCalledWith("org-3");
    expect(push).toHaveBeenCalledWith("/team");
  });

  it("says whom to ask when the server can't do it", async () => {
    deletion.mockResolvedValue({ ...AHEAD, available: false });
    await open();
    expect(await screen.findByText(/can’t delete accounts by itself yet/)).toHaveTextContent("Ask whoever runs it.");
    expect(screen.queryByLabelText(/to confirm/)).not.toBeInTheDocument();
  });

  it("takes the question back with Escape", async () => {
    const user = await open();
    await screen.findByLabelText(/Type ada@/);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Delete account…" })).toHaveFocus());
  });

  it("is there without a workspace too", () => {
    hasOrg = false;
    renderWithQuery(<SettingsPage />);
    expect(screen.getByRole("button", { name: "Delete account…" })).toBeInTheDocument();
  });
});
