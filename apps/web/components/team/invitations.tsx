"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/states";
import { ApiError, invitationsApi, type Invitation, type InvitationCreated, type Role } from "@/lib/api";
import { ago, formatDate } from "@/lib/format";
import { canManageMember, ROLE_HELP, ROLE_LABEL } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** What happened to the invitation just sent, and the link to share if the email didn't go. */
function SentNotice({ result, onDone }: { result: InvitationCreated; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const { email } = result.invitation;
  const copy = async () => {
    await navigator.clipboard.writeText(result.link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const headline = result.email_sent
    ? `Invitation emailed to ${email}.`
    : result.email_error
      ? `Invitation saved, but the email to ${email} didn’t go: ${result.email_error} Send them this link yourself.`
      : `Invitation saved. Email isn’t set up on this server, so send ${email} this link yourself.`;
  return (
    <div role="status" className="mt-3 space-y-2 rounded-md border border-border bg-elevated px-3 py-2 text-sm">
      <p className={result.email_sent ? "text-success" : result.email_error ? "text-warning" : undefined}>{headline}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-xs" title="Invitation link">
          {result.link}
        </code>
        <Button size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button size="sm" onClick={onDone}>
          Done
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone can open the link, but only someone signed in as {email} can use it. It is shown once: invite again for
        a new one.
      </p>
    </div>
  );
}

/**
 * Inviting people (admins and owners only): the form, the link from the last invitation, and the
 * invitations still waiting, which can be sent again or withdrawn.
 */
export function Invitations({ orgId, actor, grantable }: { orgId: string; actor: Role | undefined; grantable: Role[] }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [result, setResult] = useState<InvitationCreated | null>(null);

  const key = ["org", orgId, "invitations"];
  const list = useQuery({ queryKey: key, queryFn: async () => invitationsApi.list(await accessToken(), orgId) });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: key });

  const send = useMutation({
    mutationFn: async (v: { email: string; role: Role }) =>
      invitationsApi.create(await accessToken(), orgId, v.email, v.role),
    onSuccess: (created) => {
      setResult(created);
      setEmail("");
      refresh();
    },
  });
  const withdraw = useMutation({
    mutationFn: async (inv: Invitation) => invitationsApi.withdraw(await accessToken(), orgId, inv.id),
    onSettled: refresh,
  });

  const error = [send, withdraw].find((m) => m.isError)?.error;
  const rows = list.data ?? [];

  return (
    <div className="border-t border-border">
      {rows.length > 0 && (
        <div className="px-4 pt-4">
          <p className="mb-2 text-sm font-medium">Waiting to accept</p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {rows.map((inv) => {
              const manageable = canManageMember(actor, inv.role);
              return (
                <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{inv.email}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {ROLE_LABEL[inv.role]} · invited {ago(inv.created_at)}
                      {inv.invited_by ? ` by ${inv.invited_by}` : ""} ·{" "}
                      {inv.expired ? "expired" : `expires ${formatDate(inv.expires_at)}`}
                    </p>
                  </div>
                  {inv.expired && <Badge tone="warning">Expired</Badge>}
                  {manageable && (
                    <>
                      <Button
                        size="sm"
                        aria-label={`Send the invitation to ${inv.email} again`}
                        disabled={send.isPending}
                        onClick={() => send.mutate({ email: inv.email, role: inv.role })}
                      >
                        Resend
                      </Button>
                      <Button
                        size="sm"
                        className="text-danger"
                        aria-label={`Withdraw the invitation to ${inv.email}`}
                        disabled={withdraw.isPending}
                        onClick={() => {
                          if (window.confirm(`Withdraw the invitation to ${inv.email}? Its link will stop working.`))
                            withdraw.mutate(inv);
                        }}
                      >
                        Withdraw
                      </Button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {list.isError && (
        <ErrorState className="px-4 pt-3" onRetry={() => list.refetch()}>
          Couldn’t load invitations.
        </ErrorState>
      )}

      <form
        className="px-4 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) send.mutate({ email: email.trim(), role });
        }}
      >
        <p className="mb-2 text-sm font-medium">Invite someone</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="invite-email">
            Email address
          </label>
          <Input
            id="invite-email"
            type="email"
            required
            placeholder="name@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-64 max-w-full"
          />
          <label className="sr-only" htmlFor="invite-role">
            Role
          </label>
          <Select id="invite-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {grantable.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
          <Button type="submit" variant="primary" disabled={send.isPending || !email.trim()}>
            {send.isPending ? "Inviting…" : "Invite"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          {ROLE_HELP[role]} They join when they accept, signed in with this email address.
        </p>
        {result && <SentNotice result={result} onDone={() => setResult(null)} />}
        {error && <ErrorState className="mt-3">{message(error, "Something went wrong.")}</ErrorState>}
      </form>
    </div>
  );
}
