"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Composer } from "@/components/assistant/composer";
import { AnswerLoading, AssistantAnswer, UserMessage } from "@/components/assistant/message";
import { PageHeader } from "@/components/page-header";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, conversationApi, type AssistantMessage, type ConversationDetail, type Repo } from "@/lib/api";
import { isTitle, turnsOf } from "@/lib/conversations";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const messageOf = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export function ConversationView({
  orgId,
  conversationId,
  repos,
  canAsk,
}: {
  orgId: string;
  conversationId: string;
  repos: Map<string, Repo>;
  canAsk: boolean;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = ["org", orgId, "conversation", conversationId];
  const latest = useRef<HTMLElement>(null);
  const placed = useRef(false);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [failedQuestion, setFailedQuestion] = useState<string | null>(null);

  const detail = useQuery({
    queryKey: key,
    queryFn: async () => conversationApi.get(await accessToken(), orgId, conversationId),
  });
  const refreshList = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "conversations"] });

  const ask = useMutation({
    mutationFn: async (question: string) => conversationApi.ask(await accessToken(), orgId, conversationId, question),
    onMutate: (question) => {
      setPendingQuestion(question);
      setFailedQuestion(null);
    },
    onSuccess: (pair) => {
      queryClient.setQueryData<ConversationDetail>(key, (old) =>
        old ? { ...old, messages: [...old.messages, pair.user, pair.assistant], message_count: old.message_count + 2 } : old,
      );
      void queryClient.invalidateQueries({ queryKey: key });
      void refreshList();
    },
    onError: (_e, question) => setFailedQuestion(question),
    onSettled: () => setPendingQuestion(null),
  });
  const regenerate = useMutation({
    mutationFn: async (messageId: string) => conversationApi.regenerate(await accessToken(), orgId, conversationId, messageId),
    onSuccess: (fresh: AssistantMessage) => {
      queryClient.setQueryData<ConversationDetail>(key, (old) =>
        old ? { ...old, messages: old.messages.map((m) => (m.id === fresh.id ? fresh : m)) } : old,
      );
      void refreshList();
    },
  });
  const remove = useMutation({
    mutationFn: async () => conversationApi.remove(await accessToken(), orgId, conversationId),
    onSuccess: async () => {
      await refreshList();
      router.push("/assistant");
    },
  });

  const turns = turnsOf(detail.data?.messages ?? []);
  const asking = pendingQuestion ?? failedQuestion;
  const shown = turns.length + (asking ? 1 : 0);

  // The latest question goes to the top of the window, with room below it for its answer. A single one is there already.
  useEffect(() => {
    if (shown === 0) return;
    const calm = !placed.current || !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches;
    if (shown > 1) latest.current?.scrollIntoView?.({ behavior: calm ? "auto" : "smooth", block: "start" });
    placed.current = true;
  }, [shown]);

  if (detail.isPending)
    return (
      <div role="status">
        <span className="sr-only">Loading conversation…</span>
        <Skeleton className="mb-3 h-10 w-4/5" />
        <Skeleton className="mb-7 h-4 w-48" />
        <Skeleton className="h-64 rounded-lg" />
      </div>
    );
  if (detail.isError || !detail.data) {
    const notFound = detail.error instanceof ApiError && detail.error.status === 404;
    return (
      <ErrorState onRetry={notFound ? undefined : () => void detail.refetch()}>
        {notFound ? "This conversation doesn’t exist, or isn’t yours." : "Couldn’t load this conversation."}
      </ErrorState>
    );
  }

  const { title, repository, follow_up_turns = 0 } = detail.data;
  const busy = ask.isPending || regenerate.isPending;
  const turnClass = (last: boolean) => cn("scroll-mt-20", last && shown > 1 && "min-h-[calc(100dvh-15rem)]");

  return (
    <>
      <PageHeader
        title={title}
        description={
          <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
            <span className="wrap-anywhere">{repository ? `Asking about ${repository}` : "Asking across all indexed repositories"}</span>
            <ConfirmButton question="Delete it for good?" confirm="Delete conversation" busy={remove.isPending} onConfirm={() => remove.mutate()}>
              {remove.isPending ? "Deleting…" : "Delete"}
            </ConfirmButton>
          </div>
        }
      />
      {remove.isError && <ErrorState className="mb-6">{messageOf(remove.error, "Couldn’t delete this conversation.")}</ErrorState>}

      <div className="space-y-10">
        {shown === 0 && <p className="text-sm text-muted-foreground">No questions yet. Ask something about the code below.</p>}
        {turns.map(({ question, answer }, i) => {
          const last = i === turns.length - 1;
          return (
            <section key={question?.id ?? answer?.id} ref={last && !asking ? latest : undefined} aria-label={`Question ${i + 1}`} className={turnClass(last && !asking)}>
              {question && !(i === 0 && isTitle(title, question.content)) && <UserMessage text={question.content} />}
              {answer && (
                <AssistantAnswer
                  message={answer}
                  repos={repos}
                  canRegenerate={canAsk && last && !busy}
                  regenerating={regenerate.isPending && regenerate.variables === answer.id}
                  onRegenerate={() => regenerate.mutate(answer.id)}
                />
              )}
              {last && regenerate.isError && <ErrorState className="mt-3">{messageOf(regenerate.error, "Couldn’t generate this answer again.")}</ErrorState>}
            </section>
          );
        })}
        {asking && (
          <section ref={latest} aria-label={`Question ${shown}`} className={cn("arrive", turnClass(true))}>
            <UserMessage text={asking} />
            {pendingQuestion ? (
              <AnswerLoading>Searching the code and writing an answer…</AnswerLoading>
            ) : (
              <ErrorState onRetry={canAsk ? () => ask.mutate(asking) : undefined}>{messageOf(ask.error, "Could not get an answer.")}</ErrorState>
            )}
          </section>
        )}
      </div>

      {canAsk ? (
        <>
          {shown > 0 && <p className="mt-6 max-w-[72ch] text-xs leading-relaxed text-muted-foreground">{followUpHint(follow_up_turns)}</p>}
          <div className="sticky bottom-0 z-10 -mx-1 bg-background px-1 pb-3 pt-2">
            <Composer pending={busy} placeholder={shown > 0 ? "Ask a follow-up question…" : "Ask about this code…"} onSend={(q) => ask.mutate(q)} />
          </div>
        </>
      ) : (
        <p className="mt-8 border-t border-border pt-4 text-sm text-muted-foreground">Viewers can read conversations but not ask new questions.</p>
      )}
    </>
  );
}

/** What the person should know about how a new question relates to the earlier ones. */
export function followUpHint(turns: number): string {
  if (turns <= 0) return "Each question is answered from your code on its own. It does not see your earlier questions or answers.";
  const what = turns === 1 ? "your last question and its answer" : `your last ${turns} questions and answers`;
  return `Follow-ups can refer to ${what}, for context only. Every answer still cites only the code found for it.`;
}
