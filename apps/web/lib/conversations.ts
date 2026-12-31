import type { AssistantMessage, Conversation, GraphSummary } from "@/lib/api";
import { daysAgo } from "@/lib/commit-days";

/** One question with its answer. The answer is missing when the server stopped before it was saved. */
export interface Turn {
  question: AssistantMessage | null;
  answer: AssistantMessage | null;
}

export function turnsOf(messages: AssistantMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    const last = turns.at(-1);
    if (message.role === "user") turns.push({ question: message, answer: null });
    else if (last && !last.answer) last.answer = message;
    else turns.push({ question: null, answer: message });
  }
  return turns;
}

/** A conversation is named after its first question, shortened when it is long. Shown as the title, it needn't stand below it again. */
export function isTitle(title: string, question: string): boolean {
  return title === question.split(/\s+/).filter(Boolean).join(" ");
}

export interface ConversationGroup {
  label: string;
  conversations: Conversation[];
}

/** Conversations under how long ago they were last used. They come newest first. */
export function byAge(conversations: Conversation[], now = new Date()): ConversationGroup[] {
  const groups: ConversationGroup[] = [];
  for (const conversation of conversations) {
    const days = daysAgo(conversation.updated_at, now);
    const label = days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Last 7 days" : "Older";
    const last = groups.at(-1);
    if (last?.label === label) last.conversations.push(conversation);
    else groups.push({ label, conversations: [conversation] });
  }
  return groups;
}

/** Questions about the files most others import: worth knowing, and counted from the import statements, so making them needs no AI. */
export function questionsAbout(map: Pick<GraphSummary, "hotspots"> | undefined, most = 3): string[] {
  return (map?.hotspots ?? [])
    .filter((file) => file.imported_by > 1)
    .slice(0, most)
    .map((file) => `What does ${file.path} do, and why do ${file.imported_by} files rely on it?`);
}
