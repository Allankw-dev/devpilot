"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { SlowStartNote } from "@/components/slow-start-note";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiError, authedApi, invitationsApi } from "@/lib/api";
import { clearInviteToken, loadInviteToken, saveInviteToken, tokenFromHash } from "@/lib/invite-token";
import { createClient } from "@/lib/supabase/client";
import { accessToken } from "@/lib/supabase/token";
import { useWorkspaceStore } from "@/lib/workspace";

type State =
  | { kind: "working" }
  | { kind: "no-link" }
  | { kind: "sign-in" }
  | { kind: "failed"; message: string; email: string | null; retry: boolean };

/**
 * Accepting an invitation: keep the link's secret, make sure someone is signed in, then join and
 * open the workspace. Signing in or up sends the person back here.
 */
export function InviteAccept() {
  const router = useRouter();
  const started = useRef(false); // accept once per visit
  const [state, setState] = useState<State>({ kind: "working" });

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fromLink = tokenFromHash(window.location.hash);
    if (fromLink) {
      saveInviteToken(fromLink);
      window.history.replaceState(null, "", "/invite"); // the secret leaves the address bar
    }
    const secret = fromLink ?? loadInviteToken();
    (async () => {
      if (!secret) {
        setState({ kind: "no-link" });
        return;
      }
      let token: string;
      try {
        token = await accessToken();
      } catch {
        setState({ kind: "sign-in" });
        return;
      }
      try {
        const joined = await invitationsApi.accept(token, secret);
        clearInviteToken();
        useWorkspaceStore.getState().select(joined.org_id); // open the workspace just joined
        router.replace("/dashboard");
      } catch (e) {
        const expired = e instanceof ApiError && e.status === 410;
        if (expired) clearInviteToken();
        const email = await authedApi
          .me(token)
          .then((me) => me.user.email)
          .catch(() => null);
        setState({
          kind: "failed",
          message: e instanceof Error ? e.message : "Couldn’t accept the invitation.",
          email,
          retry: !expired && !(e instanceof ApiError && e.status < 500),
        });
      }
    })();
  }, [router]);

  async function switchAccount() {
    await createClient().auth.signOut();
    router.push("/login?next=/invite");
  }

  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <h1 className="font-display text-4xl font-normal tracking-tight">Join a workspace</h1>
      {state.kind === "working" && (
        <div role="status" className="mt-4 text-muted-foreground">
          Accepting the invitation…
          <SlowStartNote />
        </div>
      )}
      {state.kind === "no-link" && (
        <p role="alert" className="mt-4 text-danger">
          This page needs the full invitation link. Open the link from your invitation again, or ask for a new one.
        </p>
      )}
      {state.kind === "sign-in" && (
        <div className="mt-4 space-y-4">
          <p className="text-muted-foreground">
            Sign in, or create an account, with the email address the invitation was sent to. You’ll come back here to
            join.
          </p>
          <Link href="/login?next=/invite" className={buttonVariants({ variant: "primary" })}>
            Sign in to accept
          </Link>
        </div>
      )}
      {state.kind === "failed" && (
        <div className="mt-4 space-y-4">
          <p role="alert" className="text-danger">
            {state.message}
          </p>
          {state.email && (
            <p className="text-sm text-muted-foreground">
              You’re signed in as <span className="font-mono">{state.email}</span>.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={switchAccount}>Sign in with another account</Button>
            {state.retry && <Button onClick={() => window.location.reload()}>Try again</Button>}
            <Link href="/dashboard" className={buttonVariants({ variant: "ghost" })}>
              Go to your workspaces
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}
