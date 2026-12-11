import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Invitations } from "@/components/team/invitations";
import { ApiError, type Invitation, type InvitationCreated } from "@/lib/api";
import { renderWithQuery } from "./helpers";

const list = vi.fn();
const create = vi.fn();
const withdraw = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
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

const OWNER_ROLES = ["viewer", "member", "admin", "owner"] as const;

beforeEach(() => {
  list.mockReset().mockResolvedValue([]);
  create.mockReset().mockResolvedValue(created());
  withdraw.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("<Invitations>", () => {
  it("invites an email address with a chosen role and says it was emailed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<Invitations orgId="org-1" actor="owner" grantable={[...OWNER_ROLES]} />);
    await user.type(screen.getByLabelText("Email address"), " grace@example.com ");
    await user.selectOptions(screen.getByLabelText("Role"), "viewer");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", "grace@example.com", "viewer"));
    expect(await screen.findByRole("status")).toHaveTextContent("Invitation emailed to grace@example.com.");
    expect(screen.getByLabelText("Email address")).toHaveValue("");
  });

  it("shows the link to share when email isn't set up, and copies it", async () => {
    create.mockResolvedValue(created({ email_sent: false }));
    const user = userEvent.setup(); // sets up navigator.clipboard
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    renderWithQuery(<Invitations orgId="org-1" actor="owner" grantable={[...OWNER_ROLES]} />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("Email isn’t set up on this server");
    expect(within(notice).getByTitle("Invitation link")).toHaveTextContent("https://app.example/invite#");
    await user.click(within(notice).getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://app.example/invite#secret-secret-secret-secret");
    expect(await within(notice).findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("says why the email failed and still gives the link", async () => {
    create.mockResolvedValue(created({ email_sent: false, email_error: "The email could not be sent." }));
    const user = userEvent.setup();
    renderWithQuery(<Invitations orgId="org-1" actor="owner" grantable={[...OWNER_ROLES]} />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("didn’t go: The email could not be sent.");
    expect(within(notice).getByRole("button", { name: "Copy link" })).toBeInTheDocument();
  });

  it("shows the server's reason when inviting is refused", async () => {
    create.mockRejectedValue(new ApiError("Your plan allows 3 members, counting pending invitations.", 402));
    const user = userEvent.setup();
    renderWithQuery(<Invitations orgId="org-1" actor="owner" grantable={[...OWNER_ROLES]} />);
    await user.type(screen.getByLabelText("Email address"), "grace@example.com");
    await user.click(screen.getByRole("button", { name: "Invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("counting pending invitations");
  });

  it("lists waiting invitations, marks expired ones, and can send again or withdraw after confirming", async () => {
    list.mockResolvedValue([invitation(), invitation({ id: "inv-2", email: "old@example.com", expired: true })]);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const user = userEvent.setup();
    renderWithQuery(<Invitations orgId="org-1" actor="owner" grantable={[...OWNER_ROLES]} />);
    const old = (await screen.findByText("old@example.com")).closest("li")!;
    expect(within(old).getByText("Expired")).toBeInTheDocument();
    expect(within(old).getByText(/invited just now by Ada Lovelace/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Send the invitation to old@example.com again" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith("token", "org-1", "old@example.com", "member"));

    const button = screen.getByRole("button", { name: "Withdraw the invitation to grace@example.com" });
    await user.click(button);
    expect(confirm).toHaveBeenCalledWith("Withdraw the invitation to grace@example.com? Its link will stop working.");
    expect(withdraw).not.toHaveBeenCalled();
    await user.click(button);
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith("token", "org-1", "inv-1"));
  });

  it("gives an admin no controls over an owner's invitation of an admin", async () => {
    list.mockResolvedValue([invitation({ email: "boss@example.com", role: "admin" })]);
    renderWithQuery(<Invitations orgId="org-1" actor="admin" grantable={["viewer", "member"]} />);
    await screen.findByText("boss@example.com");
    expect(screen.queryByRole("button", { name: /Withdraw/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /again/ })).not.toBeInTheDocument();
    const options = within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Viewer", "Member"]);
  });
});
