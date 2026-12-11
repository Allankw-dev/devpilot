import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InviteAccept } from "@/components/invite-accept";
import { ApiError } from "@/lib/api";
import { clearInviteToken, loadInviteToken, saveInviteToken, tokenFromHash } from "@/lib/invite-token";
import { useWorkspaceStore } from "@/lib/workspace";

const SECRET = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd";
const accept = vi.fn();
const me = vi.fn();
const token = vi.fn();
const replace = vi.fn();
const push = vi.fn();
const signOut = vi.fn();

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push }) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: () => token() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut } }) }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    authedApi: { ...actual.authedApi, me: (...a: unknown[]) => me(...a) },
    invitationsApi: { ...actual.invitationsApi, accept: (...a: unknown[]) => accept(...a) },
  };
});

function open(path: string) {
  window.history.replaceState(null, "", path);
}

beforeEach(() => {
  clearInviteToken();
  open("/invite");
  accept.mockReset().mockResolvedValue({ org_id: "org-9", org_name: "Acme", role: "member" });
  me.mockReset().mockResolvedValue({ user: { id: "u1", email: "grace@example.com", display_name: null }, organizations: [] });
  token.mockReset().mockResolvedValue("jwt");
  replace.mockReset();
  push.mockReset();
  signOut.mockReset().mockResolvedValue({});
});
afterEach(() => vi.restoreAllMocks());

describe("<InviteAccept>", () => {
  it("accepts with the link's secret, removes it from the address bar and opens the workspace", async () => {
    open(`/invite#${SECRET}`);
    render(<InviteAccept />);
    await waitFor(() => expect(accept).toHaveBeenCalledWith("jwt", SECRET));
    expect(window.location.hash).toBe("");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/dashboard"));
    expect(useWorkspaceStore.getState().orgId).toBe("org-9");
    expect(loadInviteToken()).toBeNull(); // used up
  });

  it("asks someone signed out to sign in, keeping the secret for when they come back", async () => {
    token.mockRejectedValue(new ApiError("Not signed in", 401));
    open(`/invite#${SECRET}`);
    render(<InviteAccept />);
    expect(await screen.findByRole("link", { name: "Sign in to accept" })).toHaveAttribute("href", "/login?next=/invite");
    expect(accept).not.toHaveBeenCalled();
    expect(loadInviteToken()).toBe(SECRET);
  });

  it("finishes after signing in, from the kept secret alone", async () => {
    saveInviteToken(SECRET);
    render(<InviteAccept />); // back from /login: no secret in the address
    await waitFor(() => expect(accept).toHaveBeenCalledWith("jwt", SECRET));
  });

  it("says the link is incomplete when there is no secret", async () => {
    render(<InviteAccept />);
    expect(await screen.findByRole("alert")).toHaveTextContent("needs the full invitation link");
    expect(accept).not.toHaveBeenCalled();
  });

  it("explains a wrong account and offers to switch, keeping the secret", async () => {
    accept.mockRejectedValue(new ApiError("It was sent to a different email address.", 404));
    open(`/invite#${SECRET}`);
    const user = userEvent.setup();
    render(<InviteAccept />);
    expect(await screen.findByRole("alert")).toHaveTextContent("different email address");
    expect(await screen.findByText("grace@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(loadInviteToken()).toBe(SECRET);
    await user.click(screen.getByRole("button", { name: "Sign in with another account" }));
    expect(signOut).toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/login?next=/invite");
  });

  it("forgets an expired invitation", async () => {
    accept.mockRejectedValue(new ApiError("This invitation has expired. Ask for a new one.", 410));
    open(`/invite#${SECRET}`);
    render(<InviteAccept />);
    expect(await screen.findByRole("alert")).toHaveTextContent("expired");
    expect(loadInviteToken()).toBeNull();
  });

  it("offers to try again when the server had a problem", async () => {
    accept.mockRejectedValue(new ApiError("Request failed (503)", 503));
    open(`/invite#${SECRET}`);
    render(<InviteAccept />);
    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("invite-token", () => {
  it("takes only a well-formed secret from the address", () => {
    expect(tokenFromHash(`#${SECRET}`)).toBe(SECRET);
    expect(tokenFromHash("#short")).toBeNull();
    expect(tokenFromHash("#<script>alert(1)</script>xxxxxxxxxxxx")).toBeNull();
    expect(tokenFromHash("")).toBeNull();
  });

  it("keeps a secret for a day, then forgets it", () => {
    saveInviteToken(SECRET, 1_000);
    expect(loadInviteToken(1_000 + 60_000)).toBe(SECRET);
    expect(loadInviteToken(1_000 + 25 * 60 * 60 * 1000)).toBeNull();
    expect(loadInviteToken(2_000)).toBeNull(); // and it was removed
  });

  it("ignores something else stored under its name", () => {
    window.localStorage.setItem("devpilot-invite", "{not json");
    expect(loadInviteToken()).toBeNull();
    window.localStorage.setItem("devpilot-invite", JSON.stringify({ token: "bad token", at: Date.now() }));
    expect(loadInviteToken()).toBeNull();
  });
});
