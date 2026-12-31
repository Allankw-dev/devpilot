"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight } from "lucide-react";
import { useState } from "react";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, membersApi, teamsApi, type Member, type Team, type TeamMember } from "@/lib/api";
import { isAdmin } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const message = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong.");
const nameOf = (m: TeamMember) => m.display_name || m.email;

const FACES = 4;
/** With more people than this in the workspace, a field to find someone comes with the choice. */
const MANY = 12;

/** Who is on one team. Admins press a person to put them on it or take them off; each press is saved at once. */
function OnTeam({ orgId, team, admin, everyone }: { orgId: string; team: Team; admin: boolean; everyone: Member[] | undefined }) {
  const queryClient = useQueryClient();
  const [find, setFind] = useState("");
  const key = ["org", orgId, "team", team.id, "members"];
  const members = useQuery({ queryKey: key, queryFn: async () => teamsApi.members(await accessToken(), orgId, team.id) });

  const put = (person: TeamMember, on: boolean) =>
    queryClient.setQueryData<TeamMember[]>(key, (old) => {
      const others = (old ?? []).filter((m) => m.user_id !== person.user_id);
      return on ? [...others, person] : others;
    });
  const toggle = useMutation({
    mutationFn: async ({ person, on }: { person: TeamMember; on: boolean }) => {
      const token = await accessToken();
      if (on) await teamsApi.addMember(token, orgId, team.id, person.user_id);
      else await teamsApi.removeMember(token, orgId, team.id, person.user_id);
    },
    onMutate: async ({ person, on }) => {
      await queryClient.cancelQueries({ queryKey: key });
      put(person, on);
    },
    onError: (_e, { person, on }) => put(person, !on),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: key });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "teams"] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "audit-log"] });
    },
  });

  if (members.isError)
    return (
      <ErrorState onRetry={() => members.refetch()}>Couldn’t load this team’s members.</ErrorState>
    );
  if (members.isPending || (admin && !everyone))
    return (
      <div role="status" className="flex flex-wrap gap-2">
        <span className="sr-only">Loading this team’s members…</span>
        {["w-28", "w-24", "w-32"].map((w) => (
          <Skeleton key={w} className={cn("h-8 rounded-full", w)} />
        ))}
      </div>
    );

  if (!admin)
    return members.data.length === 0 ? (
      <p className="text-sm text-muted-foreground">No one on this team yet.</p>
    ) : (
      <ul className="flex flex-wrap gap-2">
        {members.data.map((m) => (
          <li key={m.user_id} title={m.email} className="inline-flex h-8 max-w-full items-center gap-2 rounded-full bg-foreground/6 pl-1 pr-3 text-xs">
            <Avatar name={nameOf(m)} className="h-6 w-6" />
            <span className="truncate">{nameOf(m)}</span>
          </li>
        ))}
      </ul>
    );

  const on = new Set(members.data.map((m) => m.user_id));
  const wanted = find.trim().toLowerCase();
  const shown = everyone!.filter((m) => `${m.display_name ?? ""} ${m.email}`.toLowerCase().includes(wanted));
  return (
    <>
      <p id={`on-${team.id}`} className="mb-2.5 text-xs text-muted-foreground">
        Press a person to put them on the team or take them off.
      </p>
      {everyone!.length > MANY && (
        <Input aria-label={`Find someone for ${team.name}`} placeholder="Find someone" value={find} onChange={(e) => setFind(e.target.value)} className="mb-2.5" />
      )}
      <div role="group" aria-label={`People on ${team.name}`} aria-describedby={`on-${team.id}`} className="flex max-h-72 flex-wrap gap-2 overflow-y-auto p-0.5">
        {shown.map((m) => {
          const here = on.has(m.user_id);
          return (
            <button
              key={m.user_id}
              type="button"
              aria-pressed={here}
              title={m.email}
              onClick={() => toggle.mutate({ person: m, on: !here })}
              className={cn(
                "press inline-flex h-8 max-w-full items-center gap-2 rounded-full border pl-1 pr-3 text-xs font-medium",
                here ? "border-primary bg-primary/12" : "border-dashed border-border-strong text-muted-foreground hover:border-solid hover:text-foreground",
              )}
            >
              {here ? (
                <span aria-hidden className="arrive inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <Check className="h-3.5 w-3.5" />
                </span>
              ) : (
                <Avatar name={nameOf(m)} className="h-6 w-6" />
              )}
              <span className="truncate">{nameOf(m)}</span>
            </button>
          );
        })}
        {shown.length === 0 && <p className="text-sm text-muted-foreground">Nobody in this workspace matches “{find.trim()}”.</p>}
      </div>
      {toggle.isError && <ErrorState className="mt-3">{message(toggle.error)}</ErrorState>}
    </>
  );
}

/** The faces of a team, overlapping. Decorative: the number beside them says how many there are. */
function Faces({ team, people }: { team: Team; people: Map<string, Member> }) {
  // An older API doesn't name them yet.
  const faces = (team.member_ids ?? []).flatMap((id) => people.get(id) ?? []).slice(0, FACES);
  return (
    <span aria-hidden className="flex shrink-0">
      {faces.map((m) => (
        <Avatar key={m.user_id} name={nameOf(m)} className="-ml-1 h-7 w-7 bg-elevated text-[0.625rem] ring-2 ring-card first:ml-0" />
      ))}
    </span>
  );
}

export function Teams({ orgId }: { orgId: string }) {
  const { org } = useWorkspace();
  const admin = isAdmin(org?.role);
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const teamsKey = ["org", orgId, "teams"];
  const teams = useQuery({ queryKey: teamsKey, queryFn: async () => teamsApi.list(await accessToken(), orgId) });
  // The same list as the one beside it, so it is asked for once.
  const members = useQuery({ queryKey: ["org", orgId, "members"], queryFn: async () => membersApi.list(await accessToken(), orgId) });
  const people = new Map(members.data?.map((m) => [m.user_id, m]));

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: teamsKey });
    void queryClient.invalidateQueries({ queryKey: ["org", orgId, "audit-log"] });
  };
  const create = useMutation({
    mutationFn: async () => teamsApi.create(await accessToken(), orgId, name.trim()),
    onSuccess: (team) => {
      setName("");
      setOpen(team.id); // the next step is putting people on it
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: async (team: Team) => teamsApi.remove(await accessToken(), orgId, team.id),
    onSuccess: (_d, team) => {
      if (open === team.id) setOpen(null);
      refresh();
    },
  });

  const rows = teams.data ?? [];
  const error = [create, remove].find((m) => m.isError)?.error;

  return (
    <Card className="min-w-0">
      <CardHeader title="Teams" className="px-5" description="Groups of people, for example “Backend” or “Reviewers”." />
      {teams.isPending && <SkeletonRows label="Loading teams…" rows={2} className="border-t border-border" />}
      {teams.isError && (
        <ErrorState className="border-t border-border px-5 py-4" onRetry={() => teams.refetch()}>
          Couldn’t load teams.
        </ErrorState>
      )}
      {teams.isSuccess && rows.length === 0 && (
        <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
          No teams yet.{admin ? " Create the first one below." : " An admin can create teams."}
        </p>
      )}

      {rows.length > 0 && (
        <ul aria-label="Teams" className="divide-y divide-border border-t border-border">
          {rows.map((t) => {
            const shown = open === t.id;
            return (
              <li key={t.id}>
                <button
                  type="button"
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? null : t.id)}
                  className="flex w-full items-center gap-3 px-5 py-3 text-left transition-colors hover:bg-foreground/[0.035] focus-visible:-outline-offset-2"
                >
                  <ChevronRight aria-hidden className={cn("turns h-4 w-4 shrink-0 text-muted-foreground", shown && "rotate-90")} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{t.name}</span>{" "}
                    <span className="figure block text-xs text-muted-foreground">
                      {t.member_count} {t.member_count === 1 ? "person" : "people"}
                    </span>
                  </span>
                  <Faces team={t} people={people} />
                </button>
                {shown && (
                  <div className="arrive px-5 pb-4 pt-1">
                    <OnTeam orgId={orgId} team={t} admin={admin} everyone={members.data} />
                    {admin && (
                      <div className="mt-4">
                        <ConfirmButton
                          label={`Delete team ${t.name}`}
                          question="Its people stay in the workspace."
                          confirm="Delete team"
                          busy={remove.isPending}
                          onConfirm={() => remove.mutate(t)}
                        >
                          Delete team
                        </ConfirmButton>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {error && <ErrorState className="border-t border-border px-5 py-3">{message(error)}</ErrorState>}

      {admin && (
        <form
          className="flex items-center gap-2 border-t border-border px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length >= 2) create.mutate();
          }}
        >
          <label className="sr-only" htmlFor="team-name">
            Team name
          </label>
          <Input id="team-name" value={name} maxLength={80} placeholder="New team" autoComplete="off" onChange={(e) => setName(e.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" disabled={create.isPending || name.trim().length < 2}>
            {create.isPending ? "Creating…" : "Create"}
          </Button>
        </form>
      )}
    </Card>
  );
}
