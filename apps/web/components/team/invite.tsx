"use client";

import { useEffect, useRef } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { CopyButton } from "@/components/ui/copy-button";
import { Input, Select } from "@/components/ui/input";
import { Row } from "@/components/ui/row";
import { ErrorState } from "@/components/ui/states";
import type { Invitation, InvitationCreated, Role } from "@/lib/api";
import { ago, formatDate } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { cn } from "@/lib/utils";

/** What happened to the invitation just sent, and the link to share if the email didn't go. It takes the focus, so it is heard. */
export function SentNotice({ result, done, onDone, className }: { result: InvitationCreated; done: string; onDone: () => void; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  const { email } = result.invitation;
  const headline = result.email_sent
    ? `Invitation emailed to ${email}.`
    : result.email_error
      ? `Invitation saved, but the email to ${email} didn’t go: ${result.email_error} Send them this link yourself.`
      : `Invitation saved. Email isn’t set up on this server, so send ${email} this link yourself.`;
  return (
    <div ref={box} role="status" tabIndex={-1} className={cn("arrive space-y-2.5 text-sm focus-visible:outline-none", className)}>
      <p className={cn("font-medium wrap-anywhere", result.email_sent ? "text-success" : result.email_error && "text-warning")}>{headline}</p>
      <code className="block truncate rounded-md border border-border bg-foreground/6 px-3 py-2 font-mono text-xs" title="Invitation link">
        {result.link}
      </code>
      <div className="flex flex-wrap items-center gap-2">
        <CopyButton text={() => result.link}>Copy link</CopyButton>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {done}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Only someone signed in as {email} can use the link. It is shown once: invite again for a new one.
      </p>
    </div>
  );
}

/** Inviting someone (admins and owners only). The role can be picked here or by pressing a step of the stairs. */
export function InviteForm({
  email,
  onEmail,
  role,
  onRole,
  grantable,
  busy,
  error,
  focus,
  onSend,
}: {
  email: string;
  onEmail: (email: string) => void;
  role: Role;
  onRole: (role: Role) => void;
  grantable: Role[];
  busy: boolean;
  error: string | null;
  focus: boolean;
  onSend: () => void;
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim()) onSend();
      }}
    >
      <h2 className="text-lg font-medium">Invite someone</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="invite-email">
          Email address
        </label>
        <Input
          id="invite-email"
          type="email"
          required
          autoFocus={focus}
          autoComplete="off"
          placeholder="name@example.com"
          value={email}
          onChange={(e) => onEmail(e.target.value)}
          className="w-auto min-w-0 flex-1 basis-full @md:basis-52"
        />
        <label className="sr-only" htmlFor="invite-role">
          Role
        </label>
        <Select id="invite-role" value={role} onChange={(e) => onRole(e.target.value as Role)}>
          {grantable.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="primary" disabled={busy || !email.trim()}>
          {busy ? "Inviting…" : "Invite"}
        </Button>
      </div>
      {error ? (
        <ErrorState className="mt-3">{error}</ErrorState>
      ) : (
        <p className="mt-3 max-w-[52ch] text-xs leading-5 text-muted-foreground">
          Pick a step to choose what they can do. They join when they accept, signed in with this email address.
        </p>
      )}
    </form>
  );
}

/** One invitation nobody has accepted yet. */
export function InvitationRow({
  invitation: inv,
  manageable,
  busy,
  result,
  onResend,
  onWithdraw,
  onDone,
}: {
  invitation: Invitation;
  manageable: boolean;
  busy: boolean;
  result: InvitationCreated | null;
  onResend: () => void;
  onWithdraw: () => void;
  onDone: () => void;
}) {
  return (
    <Row id={`person-${inv.id}`} className="landing-spot px-5">
      <Avatar name={inv.email} className="h-9 w-9 border border-dashed border-border-strong bg-transparent text-xs text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{inv.email}</span>
          {inv.expired && <Badge tone="warning">Expired</Badge>}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {ROLE_LABEL[inv.role]}, invited{inv.expired ? "" : ` ${ago(inv.created_at)}`}
          {inv.invited_by ? ` by ${inv.invited_by}` : ""}. {inv.expired ? "Expired" : "Expires"} {formatDate(inv.expires_at)}.
        </p>
      </div>
      {manageable && (
        <div className="flex flex-wrap items-center gap-2 pl-13 sm:pl-0">
          <Button size="sm" aria-label={`Send the invitation to ${inv.email} again`} disabled={busy} onClick={onResend}>
            Send again
          </Button>
          <ConfirmButton
            label={`Withdraw the invitation to ${inv.email}`}
            question="Its link will stop working."
            confirm="Withdraw invitation"
            busy={busy}
            onConfirm={onWithdraw}
          >
            Withdraw
          </ConfirmButton>
        </div>
      )}
      {result && <SentNotice result={result} done="Done" onDone={onDone} className="w-full rounded-md bg-elevated p-4" />}
    </Row>
  );
}
