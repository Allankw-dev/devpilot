"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronsUpDown } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Input } from "@/components/ui/input";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { ApiError, workspaceApi, type OrgWithRole } from "@/lib/api";
import { config } from "@/lib/config";
import { formatDate } from "@/lib/format";
import { aRole, isAdmin } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";

const SHORTEST = 2; // the API refuses less

/** The workspace's key: its first letter, the same one as in the sidebar. A new letter drops in. */
function Key({ name }: { name: string }) {
  const letter = Array.from(name)[0]?.toUpperCase() ?? "?";
  return (
    <span aria-hidden className="key grid h-24 w-24 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground sm:h-28 sm:w-28">
      <span key={letter} className="key-letter text-5xl font-semibold sm:text-6xl">
        {letter}
      </span>
    </span>
  );
}

/** The places that carry the name, with the name as it is being typed. */
function Places({ name, who }: { name: string; who: string }) {
  const places: [where: string, what: React.ReactNode][] = [
    [
      "In the sidebar",
      <span key="s" className="flex max-w-56 items-center gap-2 rounded-md bg-muted px-2 py-1.5">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-sm bg-primary text-[0.625rem] font-semibold text-primary-foreground">
          {Array.from(name)[0]?.toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </span>,
    ],
    [
      "Above every page",
      <span key="p" className="flex min-w-0 gap-1 text-muted-foreground">
        <span className="shrink-0">{config.productName} /</span>
        <span className="truncate text-foreground">{name}</span>
        <span className="shrink-0">/ Settings</span>
      </span>,
    ],
    [
      "In invitations",
      <span key="i" className="line-clamp-2 text-muted-foreground wrap-anywhere">
        {who} invited you to <span className="text-foreground">{name}</span> on {config.productName}
      </span>,
    ],
  ];
  return (
    <dl className="grid content-start gap-3.5 text-xs">
      {places.map(([where, what]) => (
        <div key={where} className="min-w-0">
          <dt className="mb-1 text-muted-foreground">{where}</dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What the workspace is called, for admins to change, and where people will see it. */
export function WorkspaceName({ org }: { org: OrgWithRole }) {
  const { me } = useWorkspace();
  const queryClient = useQueryClient();
  const admin = isAdmin(org.role);
  const [draft, setDraft] = useState<string | null>(null); // null: nothing typed since the last save

  const rename = useMutation({
    mutationFn: async (name: string) => workspaceApi.rename(await accessToken(), org.id, name),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      setDraft(null);
    },
  });

  const name = draft ?? org.name;
  const wanted = name.trim();
  const changed = wanted !== org.name;
  const shown = wanted || org.name;

  return (
    <Slab>
      <div className="@container">
        <div className="grid gap-x-10 gap-y-7 p-5 @3xl:grid-cols-[minmax(0,1fr)_19rem] @3xl:p-7">
          <div className="flex min-w-0 flex-col gap-x-6 gap-y-5 @lg:flex-row">
            <Key name={shown} />
            <div className="min-w-0 flex-1">
              {admin ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (changed && wanted.length >= SHORTEST) rename.mutate(wanted);
                  }}
                >
                  <label htmlFor="workspace-name" className="block text-sm text-muted-foreground">
                    Workspace name
                  </label>
                  <Input
                    id="workspace-name"
                    value={name}
                    maxLength={80}
                    autoComplete="off"
                    onChange={(e) => {
                      setDraft(e.target.value);
                      rename.reset();
                    }}
                    onKeyDown={(e) => e.key === "Escape" && setDraft(null)}
                    className="mt-1.5 h-12 max-w-md text-xl font-medium"
                  />
                  <div className="mt-3 flex min-h-9 flex-wrap items-center gap-2">
                    <Button type="submit" variant="primary" disabled={!changed || wanted.length < SHORTEST || rename.isPending}>
                      {rename.isPending ? "Saving…" : "Save"}
                    </Button>
                    {changed && !rename.isPending && (
                      <Button variant="ghost" onClick={() => setDraft(null)} className="arrive max-w-full">
                        <span className="truncate">Keep “{org.name}”</span>
                      </Button>
                    )}
                    <span role="status" className="text-sm text-success">
                      {rename.isSuccess && !changed && <span className="arrive block">Saved</span>}
                    </span>
                  </div>
                  {rename.isError && (
                    <ErrorState className="mt-2">{rename.error instanceof ApiError ? rename.error.message : "Could not save the name."}</ErrorState>
                  )}
                </form>
              ) : (
                <>
                  <h2 className="text-2xl font-medium wrap-anywhere">{org.name}</h2>
                  <p className="mt-2 text-sm text-muted-foreground">Only admins and owners can rename the workspace.</p>
                </>
              )}
            </div>
          </div>
          <Places name={shown} who={me.user.display_name || me.user.email} />
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border px-5 py-3.5 text-xs text-muted-foreground @3xl:px-7">
          <span className="flex min-w-0 items-center gap-2">
            Identifier <code className="truncate font-mono text-foreground">{org.slug}</code>
            <CopyButton text={() => org.slug} label="Copy the identifier">
              Copy
            </CopyButton>
          </span>
          <span className="figure">Since {formatDate(org.created_at)}</span>
          <Link href="/team" className="group inline-flex items-center gap-1.5 text-foreground hover:text-primary @3xl:ml-auto">
            You’re {aRole(org.role)}. See who else is here
            <ArrowRight aria-hidden className="h-3.5 w-3.5 transition-transform duration-(--time-quick) group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </Slab>
  );
}
