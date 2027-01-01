"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Field, Input, Select } from "@/components/ui/input";
import { Row } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { aiApi, type AiKeys as Keys } from "@/lib/api";
import { providerName, PROVIDER_CONSOLE } from "@/lib/ai-providers";
import { formatDate } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { useWalk } from "@/lib/use-walk";
import { cn } from "@/lib/utils";

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
const number = new Intl.NumberFormat();

/** Whose key is being changed: a provider's, a new one's, or nobody's. */
export type Editing = string | null;

/** What the AI was used for lately, for everyone here. */
function Usage({ orgId }: { orgId: string }) {
  const status = useQuery({ queryKey: ["org", orgId, "ai"], queryFn: async () => aiApi.status(await accessToken(), orgId) });
  const usage = status.data?.usage;
  if (!usage || !status.data?.configured) return null;
  const numbers: [name: string, value: number, bad?: boolean][] = [
    ["Requests", usage.requests],
    ["Failed", usage.errors, usage.errors > 0],
    ["Tokens sent", usage.input_tokens],
    ["Tokens received", usage.output_tokens],
  ];
  return (
    <div className="border-t border-border px-5 py-4">
      <p className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
        The last {usage.days} days
        <Link href="/analytics" className="text-primary hover:underline">
          Every day in Analytics
        </Link>
      </p>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        {numbers.map(([name, value, bad]) => (
          <div key={name} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{name}</dt>
            <dd className={cn("figure mt-0.5 text-sm font-medium", bad && "text-danger")}>{number.format(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The AI card: for admins the workspace's own keys, in the order they answer (the API refuses anyone else), and the use for everyone. */
export function AiKeys({ orgId, isAdmin, editing, onEdit }: { orgId: string; isAdmin: boolean; editing: Editing; onEdit: (e: Editing) => void }) {
  return (
    <Card className="min-w-0">
      {isAdmin ? (
        <KeyList orgId={orgId} editing={editing} onEdit={onEdit} />
      ) : (
        <CardHeader title="AI" className="px-5" description="Admins and owners choose the providers and keys for everyone in this workspace." />
      )}
      <Usage orgId={orgId} />
    </Card>
  );
}

function KeyList({ orgId, editing, onEdit }: { orgId: string; editing: Editing; onEdit: (e: Editing) => void }) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useWalk(list);
  const key = ["org", orgId, "ai", "keys"];
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "ai"] });

  const keys = useQuery({ queryKey: key, queryFn: async () => aiApi.keys(await accessToken(), orgId) });
  const makeFirst = useMutation({
    mutationFn: async (provider: string) => aiApi.useKeyFirst(await accessToken(), orgId, provider),
    // It hops to the top as soon as it is saved, here and among the cables above.
    onSuccess: (_d, provider) =>
      queryClient.setQueryData<Keys>(key, (old) => old && { ...old, keys: [...old.keys].sort((a, b) => Number(b.provider === provider) - Number(a.provider === provider)) }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async (provider: string) => aiApi.removeKey(await accessToken(), orgId, provider),
    onSettled: refresh,
  });

  if (!keys.data)
    return (
      <>
        <CardHeader title="AI keys" className="px-5" />
        {keys.isError ? (
          <ErrorState className="border-t border-border px-5 py-4" onRetry={() => keys.refetch()}>
            Couldn’t load this workspace’s AI keys.
          </ErrorState>
        ) : (
          <SkeletonRows label="Loading the AI keys…" rows={2} className="border-t border-border" />
        )}
      </>
    );

  const data = keys.data;
  const none = data.keys.length === 0;
  const unused = data.providers.filter((p) => !data.keys.some((k) => k.provider === p.provider));
  const searchable = data.providers.some((p) => p.embeddings && data.keys.some((k) => k.provider === p.provider));
  const problem = makeFirst.error ?? remove.error;
  const edit = (which: Editing) => {
    setNote(null);
    onEdit(which);
  };
  const close = (saved?: string) => {
    onEdit(null);
    setNote(saved ?? null);
  };

  return (
    <section aria-label="AI keys" className="@container">
      <CardHeader
        title="AI keys"
        className="px-5"
        description={`The first one answers; the others step in when it has reached its limit or can’t be reached. Keys are stored encrypted and are never shown again.${none ? " Once there is one, this workspace uses only its own keys." : ""}`}
        action={
          data.available && editing === null && unused.length > 0 ? (
            <Button size="sm" className="shrink-0" onClick={() => edit("new")}>
              Add a key
            </Button>
          ) : undefined
        }
      />

      {!data.available && (
        <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">
          This server can’t store keys yet. Whoever runs it needs to set <code className="font-mono text-foreground">SECRETS_ENCRYPTION_KEY</code> (docs/AI.md).
        </p>
      )}

      {editing === "new" && data.available && (
        <div className="arrive border-t border-border px-5 py-5">
          <KeyForm orgId={orgId} data={data} provider={null} onClose={close} />
        </div>
      )}

      {!none && (
        <ul ref={list} className="relative divide-y divide-border border-t border-border">
          {data.keys.map((k, i) =>
            editing === k.provider ? (
              <li key={k.provider} data-walker={k.provider} className="px-5 py-5">
                <KeyForm orgId={orgId} data={data} provider={k.provider} onClose={close} />
              </li>
            ) : (
              <Row key={k.provider} walker={k.provider} className="px-5">
                <span aria-hidden className={cn("figure grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-medium", i === 0 ? "bg-primary text-primary-foreground" : "bg-foreground/8 text-muted-foreground")}>
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 basis-44">
                  <p className="text-sm font-medium">{providerName(k.provider)}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <code className="break-all font-mono text-foreground">{k.model}</code>, saved {formatDate(k.updated_at)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 @max-[32rem]:pl-11">
                  {i > 0 && (
                    <Button size="sm" disabled={makeFirst.isPending} onClick={() => makeFirst.mutate(k.provider)} aria-label={`Use ${providerName(k.provider)} first`}>
                      Use first
                    </Button>
                  )}
                  {data.available && (
                    <Button size="sm" onClick={() => edit(k.provider)} aria-label={`Change ${providerName(k.provider)}`}>
                      Change
                    </Button>
                  )}
                  <ConfirmButton
                    label={`Remove ${providerName(k.provider)}`}
                    question={data.keys.length === 1 ? "It is the only one: AI then works only if the server has a key of its own." : "The other keys carry on without it."}
                    confirm="Remove key"
                    busy={remove.isPending}
                    onConfirm={() => remove.mutate(k.provider)}
                  >
                    Remove
                  </ConfirmButton>
                </div>
              </Row>
            ),
          )}
        </ul>
      )}

      {((data.available && data.keys.length === 1 && editing === null) || (!none && !searchable)) && (
        <div className="grid gap-2 border-t border-border px-5 py-4 text-xs leading-5 text-muted-foreground">
          {data.available && data.keys.length === 1 && editing === null && (
            <p>A few reviews can use up a free key’s day. Add a key from a second provider, and reviews and CI analysis carry on with it.</p>
          )}
          {!searchable && <p>Reviews and CI analysis work with any of these. Searching code and asking about it also need a Google Gemini key.</p>}
        </div>
      )}
      {note && (
        <p role="status" className="arrive border-t border-border px-5 py-3 text-sm text-success">
          {note}
        </p>
      )}
      {problem && <ErrorState className="border-t border-border px-5 py-3">{message(problem, "Something went wrong.")}</ErrorState>}
    </section>
  );
}

/** Adds a key, or (with `provider`) replaces one or changes only its model. */
function KeyForm({
  orgId,
  data,
  provider: fixed,
  onClose,
}: {
  orgId: string;
  data: Keys;
  provider: string | null;
  onClose: (note?: string) => void;
}) {
  const queryClient = useQueryClient();
  const choices = data.providers.filter((p) => !data.keys.some((k) => k.provider === p.provider));
  const [provider, setProvider] = useState(fixed ?? choices[0]?.provider ?? "");
  const [apiKey, setApiKey] = useState("");
  const startingModel = (p: string) =>
    data.keys.find((k) => k.provider === p)?.model ??
    data.providers.find((x) => x.provider === p)?.default_model ??
    "";
  const [model, setModel] = useState(startingModel(provider));

  const save = useMutation({
    mutationFn: async () =>
      aiApi.saveKey(await accessToken(), orgId, provider, {
        ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
        model: model.trim(),
      }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: ["org", orgId, "ai"] });
      onClose(saved.note ?? `Checked with ${providerName(provider)} and saved.`);
    },
  });
  const form = useRef<HTMLFormElement>(null);
  // It may have been opened from the cables above: bring it into view, ready to type in.
  useEffect(() => form.current?.querySelector<HTMLElement>("select, input")?.focus(), []);
  const name = providerName(provider);
  const ready = model.trim() !== "" && (fixed !== null || apiKey.trim() !== "");

  return (
    <form
      ref={form}
      className="max-w-xl space-y-4"
      aria-label={fixed ? `Change ${name}` : "Add a key"}
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !save.isPending) save.mutate();
      }}
    >
      {fixed ? (
        <p className="text-sm font-medium">{name}</p>
      ) : (
        <Field label="Provider" htmlFor="ai-provider">
          <Select
            id="ai-provider"
            value={provider}
            disabled={save.isPending}
            wrapperClassName="block w-full"
            onChange={(e) => {
              setProvider(e.target.value);
              setModel(startingModel(e.target.value));
              save.reset();
            }}
          >
            {choices.map((p) => (
              <option key={p.provider} value={p.provider}>
                {providerName(p.provider)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field
        label="API key"
        htmlFor="ai-key"
        hint={fixed ? "Leave empty to keep the saved key." : `Create one in ${PROVIDER_CONSOLE[provider] ?? name}.`}
      >
        <Input
          id="ai-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          disabled={save.isPending}
          onChange={(e) => setApiKey(e.target.value)}
          className="font-mono"
        />
      </Field>
      <Field label="Model" htmlFor="ai-model" hint="The exact name from the provider’s model list.">
        <Input
          id="ai-model"
          value={model}
          maxLength={100}
          spellCheck={false}
          disabled={save.isPending}
          onChange={(e) => setModel(e.target.value)}
          className="font-mono"
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        Code, pull request changes and CI logs are sent to {name} when people here use AI features.
        {provider === "gemini" &&
          " On Google’s free tier, Google may use what is sent to improve its products, and people may read it. Use a paid key for private code."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" disabled={!ready || save.isPending}>
          {save.isPending ? `Checking with ${name}…` : "Check and save"}
        </Button>
        <Button disabled={save.isPending} onClick={() => onClose()}>
          Cancel
        </Button>
      </div>
      {save.isError && <ErrorState>{message(save.error, "Could not save the key.")}</ErrorState>}
    </form>
  );
}
