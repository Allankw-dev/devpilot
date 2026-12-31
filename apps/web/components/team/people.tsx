"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { InvitationRow, InviteForm, SentNotice } from "@/components/team/invite";
import { Stairs, type Standing } from "@/components/team/stairs";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Select } from "@/components/ui/input";
import { Row } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { ApiError, invitationsApi, membersApi, type Invitation, type InvitationCreated, type Member, type Role } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { aRole, assignableRoles, canManageMember, isAdmin, ROLE_ADDS, ROLE_LABEL } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong.");
const nameOf = (m: Member) => m.display_name || m.email;

/** The role a person has, as a choice. Handing out the power to manage others is asked about first; the rest is saved at once. */
function RoleChoice({
  member,
  grantable,
  busy,
  asking,
  onAsk,
  onChange,
}: {
  member: Member;
  grantable: Role[];
  busy: boolean;
  asking: Role | null;
  onAsk: (role: Role | null) => void;
  onChange: (role: Role) => void;
}) {
  // Your own list may lack the role they have now; keep it, or the field would show another.
  const options = grantable.includes(member.role) ? grantable : [member.role, ...grantable];
  const id = `role-${member.user_id}`;
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        Role of {nameOf(member)}
      </label>
      <Select
        id={id}
        value={asking ?? member.role}
        disabled={busy}
        onChange={(e) => {
          const role = e.target.value as Role;
          if (role === member.role) onAsk(null);
          else if (isAdmin(role)) onAsk(role);
          else onChange(role);
        }}
      >
        {options.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </Select>
    </>
  );
}

/** Everyone in the workspace: the stairs that show who can do what, inviting, and the list to change it in. */
export function People({ orgId }: { orgId: string }) {
  const { me, org } = useWorkspace();
  const router = useRouter();
  const queryClient = useQueryClient();
  const actor = org?.role;
  const grantable = assignableRoles(actor);
  const inviting = grantable.length > 0;

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [sent, setSent] = useState<{ result: InvitationCreated; from: "form" | "row" } | null>(null);
  const [again, setAgain] = useState(false);
  const [asking, setAsking] = useState<{ id: string; role: Role } | null>(null);

  const membersKey = ["org", orgId, "members"];
  const invitesKey = ["org", orgId, "invitations"];
  const members = useQuery({ queryKey: membersKey, queryFn: async () => membersApi.list(await accessToken(), orgId) });
  const invites = useQuery({
    queryKey: invitesKey,
    queryFn: async () => invitationsApi.list(await accessToken(), orgId),
    enabled: inviting,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: membersKey });
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "teams"] });
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "audit-log"] });
  };
  const refreshInvites = () => {
    void queryClient.invalidateQueries({ queryKey: invitesKey });
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "audit-log"] });
  };

  const change = useMutation({
    mutationFn: async (v: { member: Member; role: Role }) => membersApi.setRole(await accessToken(), orgId, v.member.user_id, v.role),
    // They walk to their new step as soon as it is saved, not after the list has loaded again.
    onSuccess: (_saved, v) =>
      queryClient.setQueryData<Member[]>(membersKey, (old) => old?.map((m) => (m.user_id === v.member.user_id ? { ...m, role: v.role } : m))),
    onSettled: () => {
      setAsking(null);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (member: Member) => membersApi.remove(await accessToken(), orgId, member.user_id),
    onSuccess: async (_d, member) => {
      if (member.user_id === me.user.id) {
        await queryClient.invalidateQueries({ queryKey: ["me"] });
        router.push("/dashboard");
      } else refresh();
    },
  });
  const send = useMutation({
    mutationFn: async (v: { email: string; role: Role; from: "form" | "row" }) => invitationsApi.create(await accessToken(), orgId, v.email, v.role),
    onMutate: () => setSent(null),
    onSuccess: (result, v) => {
      setSent({ result, from: v.from });
      if (v.from === "form") setEmail("");
      // They stand on their step at once. A new invitation replaces the one this address had.
      queryClient.setQueryData<Invitation[]>(invitesKey, (old) => old && [result.invitation, ...old.filter((i) => i.email !== result.invitation.email)]);
      refreshInvites();
    },
  });
  const withdraw = useMutation({
    mutationFn: async (inv: Invitation) => invitationsApi.withdraw(await accessToken(), orgId, inv.id),
    onSettled: refreshInvites,
  });

  const rows = members.data ?? [];
  const waiting = invites.data ?? [];
  const invited = waiting.map((i): Standing => ({ id: i.id, name: i.email, role: i.role, kind: i.expired ? "expired" : "invited" }));
  const isNew = (p: Standing) => p.id === sent?.result.invitation.id;
  // Whoever was just invited comes first, so that a crowded step doesn't hide them.
  const standing: Standing[] | undefined = members.data && [
    ...invited.filter(isNew),
    ...rows.map((m): Standing => ({ id: m.user_id, name: nameOf(m), role: m.role, kind: m.user_id === me.user.id ? "you" : "member" })),
    ...invited.filter((p) => !isNew(p)),
  ];
  const fromForm = send.variables?.from === "form";
  const memberError = [change, remove].find((m) => m.isError)?.error;
  const inviteError = withdraw.isError ? withdraw.error : send.isError && !fromForm ? send.error : null;
  const managers = rows.filter((m) => isAdmin(m.role)).map(nameOf);

  return (
    <>
      <Slab className="xl:col-span-2">
        <Stairs
          people={standing}
          lit={asking?.role ?? (inviting ? role : (actor ?? "viewer"))}
          newcomer={inviting && sent?.from !== "form" ? { name: email.trim(), role } : undefined}
          pickable={grantable}
          onPick={inviting ? setRole : undefined}
        >
          {!inviting ? (
            <>
              <h2 className="text-lg font-medium">You’re {aRole(actor ?? "viewer")} here</h2>
              <p className="mt-2 max-w-[52ch] text-sm leading-6 text-muted-foreground">
                Only admins and owners can invite people or change members.
                {managers.length > 0 && ` Ask ${managers.slice(0, 2).join(" or ")}.`}
              </p>
            </>
          ) : sent?.from === "form" ? (
            <SentNotice
              result={sent.result}
              done="Invite someone else"
              onDone={() => {
                setSent(null);
                setAgain(true);
              }}
            />
          ) : (
            <InviteForm
              email={email}
              onEmail={setEmail}
              role={role}
              onRole={setRole}
              grantable={grantable}
              busy={send.isPending && fromForm}
              error={send.isError && fromForm ? message(send.error) : null}
              focus={again}
              onSend={() => send.mutate({ email: email.trim(), role, from: "form" })}
            />
          )}
        </Stairs>
      </Slab>

      <Card className="min-w-0">
        <CardHeader title="People" className="px-5" description={members.data && `${rows.length} ${rows.length === 1 ? "person" : "people"}, longest here first.`} />
        {members.isPending && <SkeletonRows label="Loading members…" rows={4} className="border-t border-border" />}
        {members.isError && (
          <ErrorState className="border-t border-border px-5 py-4" onRetry={() => members.refetch()}>
            Couldn’t load members.
          </ErrorState>
        )}
        {rows.length > 0 && (
          <ul aria-label="Members" className="divide-y divide-border border-t border-border">
            {rows.map((m) => {
              const self = m.user_id === me.user.id;
              const manageable = !self && canManageMember(actor, m.role);
              const asked = asking?.id === m.user_id ? asking.role : null;
              const saving = change.isPending && change.variables.member.user_id === m.user_id;
              return (
                <Row key={m.user_id} id={`person-${m.user_id}`} className="landing-spot px-5">
                  <Avatar name={nameOf(m)} className="h-9 w-9 text-xs" />
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{nameOf(m)}</span>
                      {self && <Badge>you</Badge>}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {m.display_name ? `${m.email}, ` : ""}joined {formatDate(m.joined_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-13 sm:pl-0">
                    {manageable ? (
                      <RoleChoice
                        member={m}
                        grantable={grantable}
                        busy={change.isPending}
                        asking={asked ?? (saving ? change.variables.role : null)}
                        onAsk={(r) => setAsking(r && { id: m.user_id, role: r })}
                        onChange={(r) => change.mutate({ member: m, role: r })}
                      />
                    ) : (
                      <span className="text-sm text-muted-foreground">{ROLE_LABEL[m.role]}</span>
                    )}
                    {manageable && (
                      <ConfirmButton
                        label={`Remove ${nameOf(m)}`}
                        question="They lose access at once."
                        confirm="Remove from workspace"
                        keep="Keep them"
                        busy={remove.isPending}
                        onConfirm={() => remove.mutate(m)}
                      >
                        Remove
                      </ConfirmButton>
                    )}
                    {self && (
                      <ConfirmButton
                        question="You lose access until someone invites you again."
                        confirm="Leave workspace"
                        keep="Stay"
                        busy={remove.isPending}
                        onConfirm={() => remove.mutate(m)}
                      >
                        Leave
                      </ConfirmButton>
                    )}
                  </div>
                  {asked && (
                    <div role="group" aria-label={`Make ${nameOf(m)} ${aRole(asked)}?`} className="arrive w-full rounded-md bg-elevated p-4 text-sm">
                      <p className="font-medium">
                        Make {nameOf(m)} {aRole(asked)}?
                      </p>
                      <p className="mt-1 text-muted-foreground">{ROLE_ADDS[asked]}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button size="sm" disabled={change.isPending} onClick={() => change.mutate({ member: m, role: asked })}>
                          Make {asked}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={change.isPending} onClick={() => setAsking(null)}>
                          Keep as {m.role}
                        </Button>
                      </div>
                    </div>
                  )}
                </Row>
              );
            })}
          </ul>
        )}
        {memberError && <ErrorState className="border-t border-border px-5 py-3">{message(memberError)}</ErrorState>}

        {invites.isError && (
          <ErrorState className="border-t border-border px-5 py-3" onRetry={() => invites.refetch()}>
            Couldn’t load invitations.
          </ErrorState>
        )}
        {waiting.length > 0 && (
          <>
            <h4 id="waiting" className="border-t border-border bg-elevated/60 px-5 py-2 text-xs font-medium text-muted-foreground">
              Waiting to accept
            </h4>
            <ul aria-labelledby="waiting" className="divide-y divide-border border-t border-border">
              {waiting.map((inv) => (
                <InvitationRow
                  key={inv.id}
                  invitation={inv}
                  manageable={canManageMember(actor, inv.role)}
                  busy={send.isPending || withdraw.isPending}
                  result={sent?.from === "row" && sent.result.invitation.id === inv.id ? sent.result : null}
                  onResend={() => send.mutate({ email: inv.email, role: inv.role, from: "row" })}
                  onWithdraw={() => withdraw.mutate(inv)}
                  onDone={() => setSent(null)}
                />
              ))}
            </ul>
          </>
        )}
        {inviteError && <ErrorState className="border-t border-border px-5 py-3">{message(inviteError)}</ErrorState>}
      </Card>
    </>
  );
}
