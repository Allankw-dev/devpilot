"use client";

import { ArrowUp } from "lucide-react";
import { useState, ViewTransition } from "react";

import { Button } from "@/components/ui/button";
import { Slab } from "@/components/ui/slab";
import { cn } from "@/lib/utils";

export const MIN_QUESTION = 3;
export const MAX_QUESTION = 1000;
const WARN_LEFT = 100;

/**
 * The question box, in ink. Enter sends, Shift+Enter adds a line. It is the same box on the first page and below a conversation, so it
 * travels from one to the other: `large` with room to write on the first page, one row that grows with the text below a conversation.
 * `children` stands beside the button.
 */
export function Composer({
  pending,
  placeholder,
  large = false,
  onSend,
  children,
}: {
  pending: boolean;
  placeholder: string;
  large?: boolean;
  onSend: (question: string) => void;
  children?: React.ReactNode;
}) {
  const [text, setText] = useState("");
  const question = text.trim();
  const canSend = question.length >= MIN_QUESTION && !pending;
  const left = MAX_QUESTION - text.length;
  const send = () => {
    if (!canSend) return;
    onSend(question);
    setText("");
  };

  return (
    <ViewTransition name="composer" share="morph" default="none">
      <Slab className="focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
        <form
          className={cn(!large && "flex items-end")}
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <label htmlFor="assistant-question" className="sr-only">
            Question
          </label>
          <textarea
            id="assistant-question"
            value={text}
            rows={large ? 3 : 1}
            maxLength={MAX_QUESTION}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            className={cn(
              "block max-h-48 w-full resize-none bg-transparent placeholder:text-muted-foreground focus-visible:outline-none field-sizing-content",
              large ? "min-h-28 px-5 pt-5 text-lg leading-7 sm:px-6 sm:pt-6" : "min-w-0 flex-1 py-3.5 pl-4 text-[0.9375rem] leading-6",
            )}
          />
          <div className={cn("flex items-end gap-3", large ? "p-4 sm:px-6 sm:pb-5" : "shrink-0 p-2")}>
            {children && <div className="min-w-0 flex-1">{children}</div>}
            {left <= WARN_LEFT && (
              <span role="status" className={cn("figure self-center text-xs", left === 0 ? "text-warning" : "text-muted-foreground")}>
                {left} left
              </span>
            )}
            <Button type="submit" variant="primary" disabled={!canSend}>
              {pending ? (
                "Thinking…"
              ) : (
                <>
                  Ask <ArrowUp aria-hidden className="h-4 w-4" />
                </>
              )}
            </Button>
          </div>
        </form>
      </Slab>
    </ViewTransition>
  );
}
