"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Composer } from "@/components/assistant/composer";
import { AnswerLoading, UserMessage } from "@/components/assistant/message";
import { Suggestions } from "@/components/suggestions";
import { buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { ApiError, conversationApi, graphApi, type Repo } from "@/lib/api";
import { questionsAbout } from "@/lib/conversations";
import { accessToken } from "@/lib/supabase/token";

export const EXAMPLES = [
  "Explain the architecture of this repository.",
  "Where is user authentication implemented?",
  "What are the main entry points?",
  "How are errors handled?",
];

export function NewConversation({ orgId, repos, canAsk }: { orgId: string; repos: Repo[]; canAsk: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const indexed = repos.filter((r) => r.index.searchable);
  const [repoId, setRepoId] = useState("");
  const [lastQuestion, setLastQuestion] = useState<string | null>(null);
  // If asking fails after the conversation was created, retry into the same one, not a new one.
  const created = useRef<string | null>(null);
  const [locked, setLocked] = useState(false); // the repository can't change once it exists

  const about = indexed.find((r) => r.id === repoId) ?? indexed.find((r) => r.index.mapped_at);
  const map = useQuery({
    queryKey: ["org", orgId, "repo", about?.id, "graph", about?.index.mapped_at],
    queryFn: async () => graphApi.summary(await accessToken(), orgId, about?.id ?? ""),
    enabled: canAsk && !!about?.index.mapped_at,
  });
  const own = questionsAbout(map.data);

  const start = useMutation({
    mutationFn: async (question: string) => {
      const token = await accessToken();
      if (!created.current) {
        created.current = (await conversationApi.create(token, orgId, repoId || undefined)).id;
        setLocked(true);
      }
      await conversationApi.ask(token, orgId, created.current, question);
      return created.current;
    },
    onMutate: (question) => setLastQuestion(question),
    onSuccess: async (id) => {
      // The conversation is there when its page opens, so nothing flashes and the question box travels to its new place.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["org", orgId, "conversations"] }),
        queryClient.prefetchQuery({
          queryKey: ["org", orgId, "conversation", id],
          queryFn: async () => conversationApi.get(await accessToken(), orgId, id),
        }),
      ]);
      router.push(`/assistant?c=${id}`);
    },
  });

  if (indexed.length === 0) {
    return (
      <EmptyState
        title="Index a repository to start asking"
        action={
          <Link href="/repositories" className={buttonVariants({ variant: "primary" })}>
            Go to repositories
          </Link>
        }
      >
        The assistant answers from your code, so a repository has to be indexed first. Secrets and build output are skipped.
      </EmptyState>
    );
  }
  if (!canAsk) return <p className="text-sm text-muted-foreground">Viewers can read conversations but not ask new questions.</p>;

  const waiting = start.isPending || start.isSuccess; // once answered, the page is on its way to the conversation
  return (
    <>
      <Composer large pending={waiting} placeholder="Ask about this code…" onSend={(q) => start.mutate(q)}>
        <label htmlFor="assistant-repo" className="sr-only">
          Repository
        </label>
        <Select id="assistant-repo" wrapperClassName="block w-full max-w-72" value={repoId} disabled={locked || waiting} onChange={(e) => setRepoId(e.target.value)}>
          <option value="">All indexed repositories</option>
          {indexed.map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name}
            </option>
          ))}
        </Select>
      </Composer>

      {(waiting || start.isError) && lastQuestion ? (
        <div className="arrive mt-8">
          <UserMessage text={lastQuestion} />
          {start.isError ? (
            <ErrorState onRetry={() => start.mutate(lastQuestion)}>
              {start.error instanceof ApiError ? start.error.message : "Could not get an answer."}
            </ErrorState>
          ) : (
            <AnswerLoading>Searching the code and writing an answer…</AnswerLoading>
          )}
        </div>
      ) : (
        <>
          {about && own.length > 0 && <Suggestions title={`What ${about.full_name} leans on`} items={own} icon={<ArrowUp />} onPick={(q) => start.mutate(q)} />}
          <Suggestions title="To find your way around" items={EXAMPLES} icon={<ArrowUp />} onPick={(q) => start.mutate(q)} />
        </>
      )}
    </>
  );
}
