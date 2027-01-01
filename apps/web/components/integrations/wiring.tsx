"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { BrandMark } from "@/components/brand-mark";
import { Cable, type Flow } from "@/components/integrations/cable";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Skeleton } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { providerName } from "@/lib/ai-providers";
import { aiApi, api, orgApi, type AiKeys, type AiStatus, type GithubInstallation } from "@/lib/api";
import { config } from "@/lib/config";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { useWalk } from "@/lib/use-walk";
import { cn } from "@/lib/utils";

const said = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const number = new Intl.NumberFormat();

function Block({ children, empty = false, className, ...props }: React.HTMLAttributes<HTMLDivElement> & { empty?: boolean }) {
  return (
    <div
      className={cn("relative z-10 w-full shrink-0 rounded-md border p-4 wire:w-64", empty ? "border-dashed border-border-strong" : "border-border-strong/60 bg-card", className)}
      {...props}
    >
      {children}
    </div>
  );
}

/** The cable a narrow block has once per side, and a wide one in every row. */
const ACROSS = "h-10 min-w-10 flex-1 max-wire:hidden";
const DOWN = "mx-auto h-14 w-10 wire:hidden";

const Waiting = ({ children }: { children: string }) => (
  <Block role="status">
    <span className="sr-only">{children}</span>
    <Skeleton className="h-4 w-28" />
    <Skeleton className="mt-2.5 h-3 w-40" />
  </Block>
);

function accountState(i: GithubInstallation): [words: string, tone: string] {
  if (i.suspended) return ["Suspended on GitHub", "text-warning"];
  if (i.sync_status === "running") return ["Syncing…", "text-foreground"];
  return [`Last synced ${ago(i.last_synced_at)}`, "text-muted-foreground"];
}

const useGithub = (orgId: string) =>
  useQuery({
    queryKey: ["org", orgId, "github"],
    queryFn: async () => orgApi.githubStatus(await accessToken(), orgId),
    // poll while a sync is running so the numbers fill in by themselves
    refetchInterval: (q) => (q.state.data?.installations.some((i) => i.sync_status === "running") ? 3000 : false),
  });

/** The GitHub accounts, each with its own cable to DevPilot. */
function GithubSide({ orgId, isAdmin }: { orgId: string; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org", orgId] });
  const github = useGithub(orgId);
  const connect = useMutation({
    mutationFn: async () => orgApi.installUrl(await accessToken(), orgId),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const sync = useMutation({
    mutationFn: async (id: string) => orgApi.sync(await accessToken(), orgId, id),
    onSuccess: refresh,
  });
  const disconnect = useMutation({
    mutationFn: async (id: string) => orgApi.disconnect(await accessToken(), orgId, id),
    onSuccess: refresh,
  });

  const gh = github.data;
  const accounts = gh?.installations ?? [];
  const syncing = (i: GithubInstallation) => i.sync_status === "running" || (sync.isPending && sync.variables === i.id);
  const problem = [connect, sync, disconnect].find((m) => m.isError)?.error;

  const rows: { key: string; plugged: boolean; flow: Flow; block: React.ReactNode }[] = accounts.map((i) => {
    const [words, tone] = accountState(i);
    return {
      key: i.id,
      plugged: !i.suspended,
      flow: syncing(i) ? "out" : null,
      block: (
        <Block>
          <p className="truncate font-medium" title={i.account_login}>
            {i.account_login}
          </p>
          <p className={cn("mt-0.5 text-xs", tone)}>{words}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{i.repository_selection === "all" ? "All repositories" : "Chosen repositories"}</p>
          {i.sync_error && (
            <p role="status" className="mt-1.5 text-xs text-danger">
              {i.sync_error}
            </p>
          )}
          {isAdmin && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" aria-label={`Sync ${i.account_login} now`} disabled={syncing(i) || i.suspended || sync.isPending} onClick={() => sync.mutate(i.id)}>
                Sync now
              </Button>
              <ConfirmButton
                label={`Disconnect ${i.account_login}`}
                question="Its synced data is removed from DevPilot. The app stays installed on GitHub until you remove it there."
                confirm="Disconnect account"
                busy={disconnect.isPending}
                onConfirm={() => disconnect.mutate(i.id)}
              >
                Disconnect
              </ConfirmButton>
            </div>
          )}
        </Block>
      ),
    };
  });
  if (rows.length === 0)
    rows.push({
      key: "none",
      plugged: false,
      flow: null,
      block: github.isPending ? (
        <Waiting>Loading the GitHub connection…</Waiting>
      ) : (
        <Block empty>
          {github.isError ? (
            <ErrorState onRetry={() => github.refetch()}>Couldn’t load GitHub status.</ErrorState>
          ) : !gh!.configured ? (
            <p className="text-sm text-muted-foreground">GitHub isn’t set up on the server yet.</p>
          ) : isAdmin ? (
            <>
              <p className="text-sm text-muted-foreground">No account connected yet. DevPilot only asks for read access.</p>
              <Button variant="primary" className="mt-3" disabled={connect.isPending} onClick={() => connect.mutate()}>
                {connect.isPending ? "Opening GitHub…" : "Connect GitHub"}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">No account connected yet. An admin of this workspace needs to connect GitHub.</p>
          )}
        </Block>
      ),
    });

  return (
    <section aria-label="GitHub" className="flex min-w-0 flex-col justify-center">
      <h2 className="mb-3 text-sm font-medium">GitHub</h2>
      <ul className="grid gap-4">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center">
            {r.block}
            <Cable plugged={r.plugged} flow={r.flow} className={ACROSS} />
          </li>
        ))}
      </ul>
      {gh && !gh.configured && gh.missing.length > 0 && (
        <p className="mt-3 text-xs leading-5 text-muted-foreground wrap-anywhere wire:max-w-64">
          Missing: <code className="font-mono text-foreground">{gh.missing.join(", ")}</code>. See docs/GITHUB.md.
        </p>
      )}
      {problem && <ErrorState className="mt-3">{said(problem, "Something went wrong.")}</ErrorState>}
      <Cable plugged={rows.some((r) => r.plugged)} flow={rows.some((r) => r.flow) ? "out" : null} className={DOWN} />
    </section>
  );
}

function Lamp({ label, ok }: { label: string; ok: boolean | undefined }) {
  return (
    <li className="flex items-center gap-2.5">
      <span aria-hidden className={cn("h-2 w-2 rounded-full", ok === undefined ? "bg-border-strong" : ok ? "bg-success" : "bg-danger")} />
      <span className="flex-1">{label}</span>
      <span className={cn("text-xs", ok === false ? "text-danger" : "text-muted-foreground")}>{ok === undefined ? "Checking…" : ok ? "Connected" : "Unreachable"}</span>
    </li>
  );
}

/** DevPilot itself, with what its server depends on. Asked once, and again when someone comes back: a timer would keep a free server awake. */
function Middle() {
  const health = useQuery({ queryKey: ["health"], queryFn: api.health });
  const data = health.data;
  return (
    <section aria-label="Services" className="relative z-10 flex flex-col justify-center rounded-lg border border-border-strong bg-elevated p-5">
      <BrandMark className="h-11 w-11" />
      <h2 className="mt-3 font-medium">{config.productName}</h2>
      <ul className="mt-4 grid gap-2.5 text-sm">
        <Lamp label="API" ok={health.isPending ? undefined : !health.isError} />
        {!health.isError && (
          <>
            <Lamp label="Database" ok={data && data.database === "ok"} />
            <Lamp label="Redis" ok={data && data.redis === "ok"} />
          </>
        )}
      </ul>
      {health.isError && (
        <ErrorState className="mt-3 text-xs" onRetry={() => health.refetch()}>
          Can’t reach the server. It may be starting up, which can take a minute or two.
        </ErrorState>
      )}
    </section>
  );
}

/** Who answers, in order. An admin's list of keys knows every model; the status knows only the first one's. */
function providersOf(ai: AiStatus | undefined, keys: AiKeys | undefined): { id: string; model: string | null }[] {
  if (keys?.keys.length) return keys.keys.map((k) => ({ id: k.provider, model: k.model }));
  if (!ai?.configured || !ai.provider) return [];
  return [{ id: ai.provider, model: ai.model }, ...ai.fallbacks.map((id) => ({ id, model: null }))];
}

/** The AI providers, each at the end of a cable. The first one answers; the others step in when it can't. */
function AiSide({ orgId, isAdmin, onAddKey }: { orgId: string; isAdmin: boolean; onAddKey: () => void }) {
  const queryClient = useQueryClient();
  const list = useRef<HTMLUListElement>(null);
  useWalk(list);
  const github = useGithub(orgId); // the same request as the side across
  const status = useQuery({
    queryKey: ["org", orgId, "ai"],
    queryFn: async () => aiApi.status(await accessToken(), orgId),
  });
  const keys = useQuery({
    queryKey: ["org", orgId, "ai", "keys"],
    queryFn: async () => aiApi.keys(await accessToken(), orgId),
    enabled: isAdmin,
  });
  const test = useMutation({
    mutationFn: async () => aiApi.test(await accessToken(), orgId),
    // the test is recorded as usage, so refresh the numbers (also after a failed test)
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "ai"] }),
  });
  const ai = status.data;
  const providers = providersOf(ai, keys.data);
  const answered = (id: string) => test.isSuccess && test.data.provider === id;
  const flow = (id: string, i: number): Flow => (test.isPending && i === 0 ? "out" : answered(id) ? "back" : null);

  return (
    <section aria-label="AI" className="flex min-w-0 flex-col justify-center">
      <Cable plugged={providers.length > 0} flow={test.isPending ? "out" : test.isSuccess ? "back" : null} className={cn(DOWN, "h-20")} />
      {/* On a narrow block the heading stands beside the cable, which ends at the first provider. */}
      <div className="mb-3 flex h-5 items-center max-wire:-mt-8 justify-between gap-3 wire:ml-auto wire:w-64">
        <h2 className="text-sm font-medium">AI</h2>
        {ai?.configured && <p className="text-xs text-muted-foreground">{ai.own_keys ? "Workspace’s own keys" : "The server’s key"}</p>}
      </div>
      <ul ref={list} className="relative grid gap-4">
        {providers.map((p, i) => (
          <li key={p.id} data-walker={p.id} className="flex items-center">
            <Cable plugged spare={i > 0} flow={flow(p.id, i)} className={ACROSS} />
            <Block>
              <p className="truncate font-medium">{providerName(p.id)}</p>
              {p.model && (
                <code className="mt-0.5 block truncate font-mono text-xs text-muted-foreground" title={p.model}>
                  {p.model}
                </code>
              )}
              <p className="mt-0.5 text-xs text-muted-foreground">{i === 0 ? "Answers first" : "Steps in when it can’t"}</p>
              {isAdmin && i === 0 && (
                <Button size="sm" className="mt-3" disabled={test.isPending} onClick={() => test.mutate()}>
                  {test.isPending ? "Testing…" : "Test AI connection"}
                </Button>
              )}
              {answered(p.id) && (
                <p role="status" className="arrive mt-2 text-xs text-success">
                  Replied in {number.format(test.data!.latency_ms)} ms ({number.format(test.data!.input_tokens + test.data!.output_tokens)} tokens).
                </p>
              )}
            </Block>
          </li>
        ))}
        {providers.length === 0 && (
          <li className="flex items-center">
            <Cable plugged={false} className={ACROSS} />
            {status.isPending ? (
              <Waiting>Loading the AI connection…</Waiting>
            ) : (
              <Block empty>
                {status.isError ? (
                  <ErrorState onRetry={() => status.refetch()}>Couldn’t load AI status.</ErrorState>
                ) : ai!.own_keys_available ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      No AI key yet. {!isAdmin && "An admin can add one here. "}The dependency map, Impact and merge briefs work without it.
                    </p>
                    {isAdmin && (
                      <Button variant={github.data?.installations.length ? "primary" : "outline"} className="mt-3" onClick={onAddKey}>
                        Add an AI key
                      </Button>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">AI isn’t set up on the server yet.</p>
                )}
              </Block>
            )}
          </li>
        )}
      </ul>
      {isAdmin && ai && !ai.configured && !ai.own_keys_available && ai.missing.length > 0 && (
        <p className="mt-3 text-xs leading-5 text-muted-foreground wrap-anywhere wire:ml-auto wire:w-64">
          Missing settings: <code className="font-mono text-foreground">{ai.missing.join(", ")}</code>. See docs/AI.md.
        </p>
      )}
      {test.isError && <ErrorState className="mt-3 wire:ml-auto wire:w-64">{said(test.error, "The test failed.")}</ErrorState>}
    </section>
  );
}

/** What DevPilot is connected to, as cables with plugs: GitHub on one side, AI on the other. What is missing hangs loose, with the way to connect it. */
export function Wiring({ orgId, isAdmin, onAddKey }: { orgId: string; isAdmin: boolean; onAddKey: () => void }) {
  return (
    <Slab className="overflow-x-clip">
      <div className="@container">
        <div className="grid grid-cols-1 p-5 wire:grid-cols-[minmax(0,1fr)_13rem_minmax(0,1fr)] wire:p-7">
          <GithubSide orgId={orgId} isAdmin={isAdmin} />
          <Middle />
          <AiSide orgId={orgId} isAdmin={isAdmin} onAddKey={onAddKey} />
        </div>
        <div className="grid gap-x-10 gap-y-3 border-t border-border px-5 py-4 text-xs leading-5 text-muted-foreground wire:grid-cols-2 wire:px-7">
          <p>
            <span className="text-foreground">From GitHub:</span> code, pull requests, issues, and CI runs with their logs. Going back: only a merge brief that
            someone here confirmed.
          </p>
          <p>
            <span className="text-foreground">To the AI:</span> only the code, changes and log lines a question, review or analysis needs. Lines that look like
            passwords or keys are left out.
          </p>
        </div>
      </div>
    </Slab>
  );
}
