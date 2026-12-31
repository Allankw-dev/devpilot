"use client";

import { useState } from "react";

import { CodeText } from "@/components/landing/demo-code";
import { CHANGED_FILE, DEPENDENTS } from "@/components/landing/hero-story";
import { at } from "@/components/landing/play";
import { cn } from "@/lib/utils";

const QUESTION = "What happens when a session expires?";
// The Assistant reads the default branch, so its line 6 is the one from before the change.
const LOGIN = DEPENDENTS.find((file) => file.name === "login.ts")!;
const SOURCES = [
  { place: `${CHANGED_FILE.name}:6`, code: CHANGED_FILE.rows.find((row) => row.change === "removed")!.code.trim() },
  { place: `${LOGIN.name}:4`, code: LOGIN.code[3].trim() },
];

/** An answer whose sources light up with the sentence they stand behind. */
export function AskDemo() {
  const [source, setSource] = useState(0);
  const cite = (index: number) => (
    <button
      type="button"
      aria-pressed={source === index}
      aria-label={`Show source ${index + 1}, ${SOURCES[index].place}`}
      onClick={() => setSource(index)}
      onPointerEnter={(event) => event.pointerType === "mouse" && setSource(index)}
      className={cn(
        "press mx-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-sm px-1.5 font-mono text-xs font-medium",
        source === index ? "bg-primary text-primary-foreground" : "bg-primary/15 text-primary hover:bg-primary/25",
      )}
    >
      {index + 1}
    </button>
  );
  return (
    <>
      <p className="ml-auto w-fit max-w-full rounded-lg rounded-br-sm bg-primary px-3.5 py-2 text-sm text-primary-foreground">
        <span className="play-type block" style={at(150)}>
          {QUESTION}
        </span>
      </p>
      <div className="play mt-5 text-[0.95rem] leading-loose" style={at(1500, "translateY(16px)")}>
        <p>
          readSession returns null once the expiry time has passed. {cite(0)} login.ts hands that straight to its caller, so the visitor
          counts as signed out. {cite(1)}
        </p>
      </div>
      <ul className="mt-5 space-y-2">
        {SOURCES.map((item, index) => (
          <li key={item.place} className="play" style={at(1900 + index * 120, "translateY(24px)")}>
            <div
              className={cn(
                "source flex gap-3 rounded-md border p-3 font-mono text-[0.7rem] leading-5 sm:text-xs sm:leading-5",
                source === index ? "border-primary bg-primary/15" : "border-border bg-sidebar",
              )}
            >
              <span className={source === index ? "text-primary" : "text-muted-foreground"}>{index + 1}</span>
              <div className="min-w-0">
                <p className="text-muted-foreground">{item.place}</p>
                <CodeText>{item.code}</CodeText>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
