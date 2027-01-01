"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { ToType } from "@/components/settings/delete-workspace";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { accountApi, ApiError, type AccountDeletion, type WorkspaceRef } from "@/lib/api";
import { privacy } from "@/lib/privacy";
import { createClient } from "@/lib/supabase/client";
import { accessToken } from "@/lib/supabase/token";

const SETTLE = {
  only_owner: { why: "Others are in it, and you are its only owner. Make someone else an owner, or delete the workspace.", where: "/team", action: "Open its team" },
  paid_plan: { why: "It has a paid plan that would go on costing. Cancel the plan first.", where: "/settings", action: "Open its settings" },
} as const;

function Names({ of }: { of: WorkspaceRef[] }) {
  return (
    <ul className="mt-1 list-disc pl-5 marker:text-border-strong">
      {of.map((w) => (
        <li key={w.id} className="wrap-anywhere">
          {w.name}
        </li>
      ))}
    </ul>
  );
}

/** What has to be settled first, or what will happen and the address to type. */
function Steps({ ahead, email, onBack }: { ahead: AccountDeletion; email: string; onBack: () => void }) {
  const router = useRouter();
  const { select } = useWorkspace();
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async () => accountApi.remove(await accessToken(), typed.trim()),
    onSuccess: async () => {
      // Only here: the sign-in is gone at Supabase already, so there is nothing left to sign out of there.
      await createClient().auth.signOut({ scope: "local" });
      window.location.replace("/login?deleted=1"); // a fresh page, so nothing of the old account stays in memory
    },
  });
  const sure = typed.trim().toLowerCase() === email.toLowerCase();

  if (ahead.blocked.length > 0)
    return (
      <div className="arrive space-y-3 text-sm">
        <p className="font-medium">First settle {ahead.blocked.length === 1 ? "this workspace" : "these workspaces"}:</p>
        <ul className="space-y-2">
          {ahead.blocked.map((w) => (
            <li key={w.id} className="rounded-md bg-elevated px-4 py-3">
              <p className="font-medium wrap-anywhere">{w.name}</p>
              <p className="mt-0.5 text-muted-foreground">{SETTLE[w.reason].why}</p>
              <Button
                size="sm"
                className="mt-2.5"
                aria-label={`${SETTLE[w.reason].action}: ${w.name}`}
                onClick={() => {
                  select(w.id);
                  router.push(SETTLE[w.reason].where);
                }}
              >
                {SETTLE[w.reason].action}
              </Button>
            </li>
          ))}
        </ul>
        <Button variant="ghost" size="sm" onClick={onBack}>
          Close
        </Button>
      </div>
    );
  return (
    <form
      className="arrive space-y-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (sure && !remove.isPending) remove.mutate();
      }}
      onKeyDown={(e) => e.key === "Escape" && !remove.isPending && !remove.isSuccess && onBack()}
    >
      {ahead.deletes.length > 0 && (
        <div>
          <p>
            <strong className="font-medium text-danger">Deleted with your account,</strong> because nobody else is in {ahead.deletes.length === 1 ? "it" : "them"}:
          </p>
          <Names of={ahead.deletes} />
        </div>
      )}
      {ahead.leaves.length > 0 && (
        <div>
          <p>You leave these workspaces. They stay, without your name and address:</p>
          <Names of={ahead.leaves} />
        </div>
      )}
      <p className="text-muted-foreground">Your questions to the assistant go too. This can’t be undone. The app stays installed on GitHub until you remove it there.</p>
      <div className="space-y-2">
        <label htmlFor="confirm-account" className="block">
          Type <ToType text={email} typed={typed} anyCase /> to confirm
        </label>
        <Input id="confirm-account" type="email" autoFocus value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" className="border-danger text-danger" disabled={!sure || remove.isPending || remove.isSuccess}>
          {remove.isPending || remove.isSuccess ? "Deleting…" : "Delete my account"}
        </Button>
        <Button variant="ghost" onClick={onBack} disabled={remove.isPending || remove.isSuccess}>
          Keep it
        </Button>
      </div>
      {remove.isError && <ErrorState>{remove.error instanceof ApiError ? remove.error.message : "Could not delete the account. Nothing was deleted."}</ErrorState>}
    </form>
  );
}

/** Deleting one's own account. It asks the server only once it is opened. */
export function DeleteAccount({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  const ahead = useQuery({
    queryKey: ["me", "deletion"],
    queryFn: async () => accountApi.deletion(await accessToken()),
    enabled: open,
    staleTime: 0, // someone may have come back from handing a workspace over
  });
  const back = () => {
    setOpen(false);
    requestAnimationFrame(() => first.current?.focus());
  };
  return (
    <div className="border-t border-border px-5 py-4">
      {!open && (
        <Button ref={first} size="sm" className="border-danger/60 text-danger hover:border-danger" onClick={() => setOpen(true)}>
          Delete account…
        </Button>
      )}
      {open && ahead.isPending && <SkeletonRows label="Looking at your workspaces…" rows={1} className="-mx-4" />}
      {open && ahead.isError && <ErrorState onRetry={() => ahead.refetch()}>Couldn’t look at your workspaces.</ErrorState>}
      {open && ahead.data && !ahead.data.available && (
        <p role="status" className="arrive text-sm text-muted-foreground">
          This server can’t delete accounts by itself yet.{" "}
          {privacy ? (
            <>
              Write to{" "}
              <a href={privacy.contact.href} className="text-primary underline underline-offset-2">
                {privacy.contact.label}
              </a>{" "}
              and it is done for you.
            </>
          ) : (
            "Ask whoever runs it."
          )}
        </p>
      )}
      {open && ahead.data?.available && <Steps ahead={ahead.data} email={email} onBack={back} />}
    </div>
  );
}
