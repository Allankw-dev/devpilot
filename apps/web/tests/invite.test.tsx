import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { People } from "@/components/team/people";
import { ApiError, type Invitation, type InvitationCreated, type Role } from "@/lib/api";
import { ME, member, ORG, renderWithQuery } from "./helpers";

const list = vi.fn();
const create = vi.fn();
const withdraw = vi.fn();
let role: Role = "owner";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: ME, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    membersApi: { ...actual.membersApi, list: async () => [member({ user_id: "u1", display_name: "Ada Lovelace", email: "ada@example.com", role })] },
    invitationsApi: {
      list: (...a: unknown[]) => list(...a),
      create: (...a: unknown[]) => create(...a),
      withdraw: (...a: unknown[]) => withdraw(...a),
      accept: vi.fn(),
    },
  };
});

const invitation = (over: Partial<Invitation> = {}): Invitation => ({
  id: "inv-1",
  email: "grace@example.com",
  role: "member",
  invited_by: "Ada Lovelace",
  created_at: new Date().toISOString(),
  expires_at: "2026-12-18T10:00:00Z",
  expired: false,
  ...over,
});

const created = (over: Partial<InvitationCreated> = {}): InvitationCreated => ({
  invitation: invitation(),
  link: "https://app.example/invite#secret-secret-secret-secret",
  email_sent: true,
  email_error: null,
  ...over,
});

beforeEach(() => {
  role = "owner";
  list.mockReset().mockResolvedValue([]);
  create.mockReset().mockResolvedValue(created());
  withdraw.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("inviting people", () => {
  it("invites an email address with a chosen role and says it was emailed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.type(screen.getByLabelText("Email address"), " grace@example.com ");
    await user.selectOptions(screen.getByLabelText("Role"), "viewer");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", "grace@example.com", "viewer"));
    expect(await screen.findByText(/Invitation emailed/)).toHaveTextContent("Invitation emailed to grace@example.com.");
    expect(screen.getByRole("status")).toHaveFocus(); // heard by a screen reader, and the form is out of the way
    await user.click(screen.getByRole("button", { name: "Invite someone else" }));
    expect(screen.getByLabelText("Email address")).toHaveValue("");
    expect(screen.getByLabelText("Email address")).toHaveFocus();
  });

  it("shows the link to share when email isn't set up, and copies it", async () => {
    create.mockResolvedValue(created({ email_sent: false }));
    const user = userEvent.setup(); // sets up navigator.clipboard
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    renderWithQuery(<People orgId="org-1" />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    const notice = (await screen.findByText(/^Invitation saved/)).closest<HTMLElement>("[role=status]")!;
    expect(notice).toHaveTextContent("Email isn’t set up on this server");
    expect(within(notice).getByTitle("Invitation link")).toHaveTextContent("https://app.example/invite#");
    await user.click(within(notice).getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://app.example/invite#secret-secret-secret-secret");
    expect(await within(notice).findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("says why the email failed and still gives the link", async () => {
    create.mockResolvedValue(created({ email_sent: false, email_error: "The email could not be sent." }));
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    const notice = (await screen.findByText(/^Invitation saved/)).closest<HTMLElement>("[role=status]")!;
    expect(notice).toHaveTextContent("didn’t go: The email could not be sent.");
    expect(within(notice).getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("shows the server's reason when inviting is refused", async () => {
    create.mockRejectedValue(new ApiError("Your plan allows 3 members, counting pending invitations.", 402));
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("counting pending invitations");
  });

  it("lists waiting invitations, marks expired ones, and can send again or withdraw after confirming", async () => {
    list.mockResolvedValue([invitation(), invitation({ id: "inv-2", email: "old@example.com", expired: true })]);
    create.mockResolvedValue(created({ invitation: invitation({ id: "inv-2", email: "old@example.com" }), email_sent: false }));
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    const old = (await screen.findByText("old@example.com")).closest("li")!;
    expect(within(old).getByText("Expired")).toBeInTheDocument();
    expect(within(old).getByText(/invited by Ada Lovelace/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Send the invitation to old@example.com again" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", "old@example.com", "member"));
    // The new link stands with the invitation it belongs to, not in the form.
    expect(await within(old).findByTitle("Invitation link")).toHaveTextContent("https://app.example/invite#");
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Withdraw the invitation to grace@example.com" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    expect(screen.getByRole("group", { name: "Its link will stop working." })).toBeInTheDocument();
    expect(withdraw).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Withdraw invitation" }));
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith("token", "org-1", "inv-1"));
  });

  it("gives an admin no controls over an owner's invitation of an admin", async () => {
    role = "admin";
    list.mockResolvedValue([invitation({ email: "boss@example.com", role: "admin" })]);
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("boss@example.com");
    expect(screen.queryByRole("button", { name: /Withdraw/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /again/ })).not.toBeInTheDocument();
    const options = within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Viewer", "Member"]);
    const steps = within(screen.getByRole("list", { name: /^Roles/ })).getAllByRole("button");
    expect(steps.map((s) => s.textContent?.slice(0, 6))).toEqual(["Member", "Viewer"]);
  });

  it("lets the role be picked by pressing a step, in step with the field", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("Ada Lovelace", { selector: "p span" });
    const admin = within(screen.getByRole("list", { name: /^Roles/ })).getByRole("button", { name: /^Admin/ });
    expect(admin).toHaveAttribute("aria-pressed", "false");
    await user.click(admin);
    expect(admin).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Role")).toHaveValue("admin");
    await user.type(screen.getByLabelText("Email address"), "grace@example.com{Enter}");
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", "grace@example.com", "admin"));
  });

  it("puts those who were invited on the step waiting for them, and leads to their row", async () => {
    list.mockResolvedValue([invitation(), invitation({ id: "inv-2", email: "old@example.com", expired: true, role: "viewer" })]);
    renderWithQuery(<People orgId="org-1" />);
    const grace = await screen.findByRole("link", { name: "grace@example.com, invited" });
    expect(grace.closest("li")).toHaveTextContent("Member");
    expect(document.querySelector(grace.getAttribute("href")!)).toHaveTextContent("grace@example.com");
    expect(screen.getByRole("link", { name: "old@example.com, invitation expired" }).closest("li")).toHaveTextContent("Viewer");
    expect(screen.getByRole("link", { name: "Ada Lovelace, you" })).toBeInTheDocument();
  });

  it("shows the person on their step as soon as the invitation is saved, however crowded it is", async () => {
    list.mockResolvedValueOnce(Array.from({ length: 6 }, (_, n) => invitation({ id: `w${n}`, email: `waiting${n}@example.com` }))).mockReturnValue(new Promise(() => {}));
    create.mockResolvedValue(created({ invitation: invitation({ id: "inv-9", email: "nadia@example.com" }) }));
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("waiting0@example.com");
    expect(document.querySelector("[data-walker=newcomer]")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Email address"), "nadia@example.com{Enter}");
    expect(await screen.findByRole("link", { name: "nadia@example.com, invited" })).toBeInTheDocument();
    expect(document.querySelector("[data-walker=newcomer]")).not.toBeInTheDocument(); // no one else is being invited yet
  });

  it("says when the invitations can't be loaded, and tries again", async () => {
    list.mockRejectedValueOnce(new Error("boom")).mockResolvedValue([invitation()]);
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load invitations.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("grace@example.com")).toBeInTheDocument();
  });
});
