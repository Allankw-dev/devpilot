import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { People } from "@/components/team/people";
import { ApiError, type Role } from "@/lib/api";
import { ROLE_ADDS } from "@/lib/roles";
import { member, ME, ORG, renderWithQuery } from "./helpers";

const list = vi.fn();
const invites = vi.fn();
const setRole = vi.fn();
const remove = vi.fn();
const push = vi.fn();
let role: Role = "owner";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: ME, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    membersApi: {
      list: (...a: unknown[]) => list(...a),
      setRole: (...a: unknown[]) => setRole(...a),
      remove: (...a: unknown[]) => remove(...a),
    },
    invitationsApi: {
      list: (...a: unknown[]) => invites(...a),
      create: vi.fn(),
      withdraw: vi.fn(),
      accept: vi.fn(),
    },
  };
});

const self = member({ user_id: "u1", email: "ada@example.com", display_name: "Ada Lovelace", role: "owner" });
const grace = member({ user_id: "u2" });
const admin = member({ user_id: "u3", email: "linus@example.com", display_name: "Linus", role: "admin" });
const viewer = member({ user_id: "u4", email: "view@example.com", display_name: null, role: "viewer" });

beforeEach(() => {
  role = "owner";
  list.mockReset().mockResolvedValue([self, grace, admin, viewer]);
  invites.mockReset().mockResolvedValue([]);
  setRole.mockReset().mockResolvedValue(member());
  remove.mockReset().mockResolvedValue(undefined);
  push.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("<People> as an owner", () => {
  it("lists members with their names, emails and a marker for you", async () => {
    renderWithQuery(<People orgId="org-1" />);
    const you = (await screen.findByText("Ada Lovelace")).closest("li")!;
    expect(within(you).getByText("you")).toBeInTheDocument();
    expect(screen.getByText(/grace@example.com/)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Members" })).getByText("view@example.com")).toBeInTheDocument(); // no name: the email is the title
  });

  it("lets you change other people's roles but not choose your own", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("Ada Lovelace");
    expect(screen.queryByLabelText("Role of Ada Lovelace")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Role of Grace Hopper"), "viewer");
    await waitFor(() => expect(setRole).toHaveBeenCalledWith("token", "org-1", "u2", "viewer"));
  });

  it("asks before someone may manage others, and says what they will be able to do", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    const choice = await screen.findByLabelText("Role of Grace Hopper");
    await user.selectOptions(choice, "admin");
    const question = screen.getByRole("group", { name: "Make Grace Hopper an admin?" });
    expect(question).toHaveTextContent(ROLE_ADDS.admin);
    expect(setRole).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Keep as member" }));
    expect(choice).toHaveValue("member");
    expect(setRole).not.toHaveBeenCalled();

    await user.selectOptions(choice, "owner");
    await user.click(screen.getByRole("button", { name: "Make owner" }));
    await waitFor(() => expect(setRole).toHaveBeenCalledWith("token", "org-1", "u2", "owner"));
    await waitFor(() => expect(screen.queryByRole("group", { name: /^Make Grace/ })).not.toBeInTheDocument());
  });

  it("puts them on their new step as soon as it is saved, and leaves them where they were when it is refused", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    const choice = await screen.findByLabelText("Role of Grace Hopper");
    const stepOf = (name: string) => within(screen.getByRole("list", { name: /^Roles/ })).getByRole("link", { name }).closest("li")!;
    expect(stepOf("Grace Hopper")).toHaveTextContent("Member");

    setRole.mockRejectedValueOnce(new ApiError("Only an owner can manage admins and owners", 403));
    await user.selectOptions(choice, "viewer");
    expect(await screen.findByRole("alert")).toHaveTextContent("Only an owner can manage");
    expect(stepOf("Grace Hopper")).toHaveTextContent("Member");

    list.mockReturnValue(new Promise(() => {})); // the list is still on its way
    await waitFor(() => expect(choice).toBeEnabled());
    await user.selectOptions(choice, "viewer");
    await waitFor(() => expect(stepOf("Grace Hopper")).toHaveTextContent("Viewer"));
  });

  it("removes a member only after you confirm", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Remove Grace Hopper" }));
    await user.click(screen.getByRole("button", { name: "Keep them" }));
    expect(remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove Grace Hopper" }));
    await user.click(screen.getByRole("button", { name: "Remove from workspace" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("token", "org-1", "u2"));
  });

  it("offers an invitation form instead of adding people directly", async () => {
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("Ada Lovelace");
    expect(screen.getByRole("button", { name: "Invite" })).toBeDisabled(); // an email is required
    expect(screen.queryByRole("button", { name: "Add" })).not.toBeInTheDocument();
    await waitFor(() => expect(invites).toHaveBeenCalledWith("token", "org-1"));
  });

  it("lets you leave, and takes you to the dashboard afterwards", async () => {
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Leave" }));
    await user.click(screen.getByRole("button", { name: "Leave workspace" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("token", "org-1", "u1"));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
  });

  it("shows the last-owner rule from the server instead of leaving silently", async () => {
    remove.mockRejectedValue(new ApiError("An organization must keep at least one owner", 409));
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    await user.click(await screen.findByRole("button", { name: "Leave" }));
    await user.click(screen.getByRole("button", { name: "Leave workspace" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("must keep at least one owner");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("<People> for other roles", () => {
  it("lets an admin manage members and viewers but not admins or owners, and grant only those roles", async () => {
    role = "admin";
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("Ada Lovelace");
    expect(screen.getByLabelText("Role of Grace Hopper")).toBeInTheDocument();
    expect(screen.getByLabelText("Role of view@example.com")).toBeInTheDocument();
    expect(screen.queryByLabelText("Role of Linus")).not.toBeInTheDocument(); // another admin
    expect(screen.queryByRole("button", { name: "Remove Linus" })).not.toBeInTheDocument();
    const options = within(screen.getByLabelText("Role")).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Viewer", "Member"]);
  });

  it("is read-only for members: no controls, only a note", async () => {
    role = "member";
    renderWithQuery(<People orgId="org-1" />);
    await screen.findByText("Ada Lovelace");
    expect(screen.queryByLabelText("Email address")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "You’re a member here" })).toBeInTheDocument();
    expect(screen.getByText(/Only admins and owners can invite people or change members\. Ask Ada Lovelace or Linus\./)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: /^Roles/ })).queryByRole("button")).not.toBeInTheDocument();
    expect(invites).not.toHaveBeenCalled(); // the API would refuse
    expect(screen.getByRole("button", { name: "Leave" })).toBeInTheDocument(); // anyone may leave
  });

  it("shows a load error with a retry", async () => {
    list.mockRejectedValueOnce(new Error("boom")).mockResolvedValue([self]);
    const user = userEvent.setup();
    renderWithQuery(<People orgId="org-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load members.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Ada Lovelace")).toBeInTheDocument();
  });
});
