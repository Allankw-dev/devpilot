"use client";

import { Check, Minus, TriangleAlert } from "lucide-react";
import { useRef, useState } from "react";

import { useWaiting } from "@/components/landing/demo";
import { at } from "@/components/landing/play";
import { usePointerSpring } from "@/components/landing/use-pointer-spring";
import { Badge } from "@/components/ui/badge";
import { REVIEW_EXAMPLES, type ReviewExample } from "@/lib/review-examples";
import { reviewScore } from "@/lib/site";
import { cn } from "@/lib/utils";

const DROP_MS = 38;
const ROW = 10; // keys in a row on a wide screen
const TILT_DEG = { x: 4, y: 5 };
const WITH_BUG = REVIEW_EXAMPLES.filter((example) => example.result === "caught");
const WITHOUT_BUG = REVIEW_EXAMPLES.filter((example) => example.result !== "caught");

const RESULT = {
  caught: { word: "Caught", icon: Check, tone: "success", key: "key-caught", about: "The bug", said: "What the review said" },
  "false alarm": {
    word: "False alarm",
    icon: TriangleAlert,
    tone: "warning",
    key: "key-alarm",
    about: "The change, with nothing wrong in it",
    said: "What the review said anyway",
  },
  "no findings": {
    word: "No findings",
    icon: Minus,
    tone: "neutral",
    key: "key-quiet",
    about: "The change, with nothing wrong in it",
    said: "What the review said",
  },
} as const;

/** The language of an example, from its name: py-…, ts-…, ok-py-…, ok-ts-…. */
const language = (id: string) => (/^(ok-)?py-/.test(id) ? "py" : "ts");

function Keys({
  legend,
  examples,
  firstRow,
  chosen,
  choose,
}: {
  legend: string;
  examples: ReviewExample[];
  firstRow: number;
  chosen: string;
  choose: (example: ReviewExample) => void;
}) {
  return (
    <fieldset className="keys min-w-0">
      <legend className="mb-2.5 px-1 font-mono text-xs text-muted-foreground">{legend}</legend>
      <div className="keys grid grid-cols-5 gap-2 sm:grid-cols-10">
        {examples.map((example, i) => {
          const { word, icon: Icon, key } = RESULT[example.result];
          // They land in a wave from the near left corner.
          const wave = (i % ROW) + (2 - firstRow - Math.floor(i / ROW)) * 2;
          return (
            <label key={example.id} className="keys block cursor-pointer" style={at(wave * DROP_MS)}>
              <input
                type="radio"
                name="review-example"
                value={example.id}
                checked={example.id === chosen}
                onChange={() => choose(example)}
                className="sr-only"
              />
              <span className={cn("key flex h-14 flex-col justify-between rounded-md p-1.5 sm:h-16 sm:p-2 lg:h-[4.5rem]", key)}>
                <span aria-hidden className="font-mono text-[0.65rem] leading-none sm:text-xs">
                  {language(example.id)}
                </span>
                <Icon aria-hidden className="h-4 w-4 self-end sm:h-5 sm:w-5" strokeWidth={2.25} />
                <span className="sr-only">
                  {word}: {example.about}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Every example of the review score as a key. Press one, and the screen shows the change and what the review said about it. */
export function ScoreBoard({ casesUrl }: { casesUrl: string }) {
  const board = useRef<HTMLDivElement>(null);
  const deck = useRef<HTMLDivElement>(null);
  const waiting = useWaiting(board);
  const [example, setExample] = useState<ReviewExample>(WITH_BUG.find((e) => e.id === "py-retry-charges-twice") ?? WITH_BUG[0]);
  const result = RESULT[example.result];
  const keys = { chosen: example.id, choose: setExample };
  usePointerSpring(board, (x, y) => {
    deck.current?.style.setProperty("--lean-x", `${-y * TILT_DEG.x}deg`);
    deck.current?.style.setProperty("--lean-y", `${x * TILT_DEG.y}deg`);
  });

  return (
    <div className="mt-14">
      {/* On a phone this box disappears, so the screen can stay in view while someone tries the keys. */}
      <div className="contents lg:grid lg:grid-cols-12 lg:gap-14">
        <dl className="mb-10 grid grid-cols-2 gap-6 lg:col-span-5 lg:mb-0 lg:grid-cols-1 lg:content-between">
          {[
            [reviewScore.bugsCaught, "known bugs caught"],
            [reviewScore.falseAlarms, "changes without a bug got a finding anyway"],
          ].map(([figure, meaning]) => (
            <div key={meaning} className="flex flex-col-reverse justify-end gap-2">
              <dt className="text-sm text-muted-foreground lg:text-base">{meaning}</dt>
              <dd className="whitespace-nowrap font-display text-[3.25rem] leading-none tracking-[-0.02em] sm:text-7xl lg:text-8xl">{figure}</dd>
            </div>
          ))}
        </dl>
        <div
          aria-live="polite"
          className="slab top-3 z-10 min-h-[21rem] [@media(min-height:640px)]:sticky rounded-lg border border-border bg-card p-5 sm:min-h-[17.5rem] sm:p-6 lg:static! lg:col-span-7"
        >
          <div key={example.id} className="swap">
            <div className="flex items-center justify-between gap-4">
              <Badge tone={result.tone} className="shrink-0">
                {result.word}
              </Badge>
              <a
                href={`${casesUrl}/${example.id}.toml`}
                className="truncate font-mono text-[0.7rem] text-primary underline underline-offset-2 sm:text-xs"
              >
                {example.id}
              </a>
            </div>
            <h3 className="mt-4 text-xs text-muted-foreground">{result.about}</h3>
            <p className="mt-1.5 leading-snug sm:text-lg sm:leading-snug">{example.about}</p>
            <h3 className="mt-5 text-xs text-muted-foreground">{result.said}</h3>
            {example.finding ? (
              <p className="mt-1.5 leading-relaxed">
                {example.finding.title} <span className="whitespace-nowrap text-muted-foreground">({example.finding.severity})</span>
              </p>
            ) : (
              <p className="mt-1.5 leading-relaxed">Nothing, which is right.</p>
            )}
          </div>
        </div>
      </div>
      <div ref={board} data-waiting={waiting || undefined} className="board mt-10 lg:mt-2">
        <div ref={deck} className="deck mx-auto max-w-5xl space-y-5 rounded-xl p-3.5 sm:p-5">
          <Keys {...keys} legend="with a bug" firstRow={0} examples={WITH_BUG} />
          <Keys {...keys} legend="without a bug" firstRow={WITH_BUG.length / ROW} examples={WITHOUT_BUG} />
        </div>
      </div>
    </div>
  );
}
