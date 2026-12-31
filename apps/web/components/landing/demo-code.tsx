import { colored } from "@/components/landing/hero-story";

/** A line of example code, its keywords in the accent color. Long lines wrap. */
export function CodeText({ children }: { children: string }) {
  return (
    <code className="min-w-0 whitespace-pre-wrap break-words">
      {colored(children).map((part, i) => (
        <span key={i} className={part.keyword ? "text-primary" : undefined}>
          {part.text}
        </span>
      ))}
    </code>
  );
}
