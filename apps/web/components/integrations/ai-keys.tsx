"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { ErrorState } from "@/components/ui/states";
import { aiApi, type AiKeys as Keys } from "@/lib/api";
import { providerName, PROVIDER_CONSOLE } from "@/lib/ai-providers";
import { accessToken } from "@/lib/supabase/token";

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** A workspace's own AI provider keys. Only rendered for admins, and the API refuses anyone else. */
export function AiKeys({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null); // a provider, or "new"
  const [note, setNote] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "ai"] });

  const keys = useQuery({
    queryKey: ["org", orgId, "ai", "keys"],
    queryFn: async () => aiApi.keys(await accessToken(), orgId),
  });
  const makeFirst = useMutation({
    mutationFn: async (provider: string) => aiApi.useKeyFirst(await accessToken(), orgId, provider),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: async (provider: string) => aiApi.removeKey(await accessToken(), orgId, provider),
    onSettled: refresh,
  });

  if (keys.isError) {
    return (
      <ErrorState className="mt-6" onRetry={() => keys.refetch()}>
        Couldn’t load this workspace’s AI keys.
      </ErrorState>
    );
  }
  if (!keys.data) return null;

  const data = keys.data;
  const unused = data.providers.filter((p) => !data.keys.some((k) => k.provider === p.provider));
  const searchable = data.providers.some((p) => p.embeddings && data.keys.some((k) => k.provider === p.provider));
  const problem = makeFirst.error ?? remove.error;
  const close = (saved?: string | null) => {
    setEditing(null);
    setNote(saved ?? null);
  };

  return (
    <section className="mt-8" aria-label="AI keys">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">This workspace’s AI keys</h3>
        {data.available && editing === null && unused.length > 0 && (
          <Button
            size="sm"
            variant={data.keys.length === 0 ? "primary" : "outline"}
            onClick={() => {
              setNote(null);
              setEditing("new");
            }}
          >
            Add a key
          </Button>
        )}
      </div>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Add a key from one or more providers. The first one answers; the others step in when it has reached its limit
        or can’t be reached. Keys are stored encrypted and are never shown again.
        {data.keys.length === 0 && " Once there is one, this workspace uses only its own keys."}
      </p>

      {!data.available && (
        <p className="mt-3 text-sm text-muted-foreground">
          This server can’t store keys yet. Whoever runs it needs to set{" "}
          <code className="font-mono text-foreground">SECRETS_ENCRYPTION_KEY</code> (docs/AI.md).
        </p>
      )}

      {data.keys.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {data.keys.map((k, i) =>
            editing === k.provider ? (
              <li key={k.provider} className="py-4">
                <KeyForm orgId={orgId} data={data} provider={k.provider} onClose={close} />
              </li>
            ) : (
              <li key={k.provider} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {providerName(k.provider)}
                    <Badge tone={i === 0 ? "primary" : "neutral"}>{i === 0 ? "used first" : "fallback"}</Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <code className="break-all font-mono text-foreground">{k.model}</code> · saved{" "}
                    {new Date(k.updated_at).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {i > 0 && (
                    <Button
                      size="sm"
                      disabled={makeFirst.isPending}
                      onClick={() => makeFirst.mutate(k.provider)}
                      aria-label={`Use ${providerName(k.provider)} first`}
                    >
                      Use first
                    </Button>
                  )}
                  {data.available && (
                    <Button
                      size="sm"
                      onClick={() => {
                        setNote(null);
                        setEditing(k.provider);
                      }}
                      aria-label={`Change ${providerName(k.provider)}`}
                    >
                      Change
                    </Button>
                  )}
                  <Button
                    size="sm"
                    className="text-danger"
                    disabled={remove.isPending}
                    aria-label={`Remove ${providerName(k.provider)}`}
                    onClick={() => {
                      const last = data.keys.length === 1;
                      if (
                        window.confirm(
                          `Remove this workspace’s ${providerName(k.provider)} key?` +
                            (last ? " It is the only one: AI then works only if the server has a key of its own." : ""),
                        )
                      )
                        remove.mutate(k.provider);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}

      {data.available && data.keys.length === 1 && editing === null && (
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          A few reviews can use up a free key’s day. Add a key from a second provider, and reviews and CI analysis carry
          on with it.
        </p>
      )}
      {data.keys.length > 0 && !searchable && (
        <p className="mt-3 text-sm text-muted-foreground">
          Reviews and CI analysis work with any of these. Searching code and asking about it also need a Google Gemini key.
        </p>
      )}
      {editing === "new" && (
        <div className="mt-4 border-t border-border pt-4">
          <KeyForm orgId={orgId} data={data} provider={null} onClose={close} />
        </div>
      )}
      {note && (
        <p role="status" className="mt-3 text-sm">
          {note}
        </p>
      )}
      {problem && <ErrorState className="mt-3">{message(problem, "Something went wrong.")}</ErrorState>}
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
  const name = providerName(provider);
  const ready = model.trim() !== "" && (fixed !== null || apiKey.trim() !== "");

  return (
    <form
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
            wrapperClassName="block w-72"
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
