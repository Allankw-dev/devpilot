import { Demo } from "@/components/landing/demo";
import { AskDemo } from "@/components/landing/demo-ask";
import { CiDemo } from "@/components/landing/demo-ci";
import { ImpactDemo } from "@/components/landing/demo-impact";
import { ReviewDemo } from "@/components/landing/demo-review";
import { cn } from "@/lib/utils";

const STOPS = [
  {
    title: "Know what a change can break",
    body: "For each changed Python, JavaScript or TypeScript file, see which files depend on it, directly or through others, and which changed files no test reaches.",
    demo: <ImpactDemo />,
  },
  {
    title: "Review pull requests",
    body: "A review reads the diff and lists possible bugs, each with its file, how serious it is and a suggested fix. A finding about a file that isn’t in the change is dropped, and so are line numbers that aren’t in it. You decide what to do with the rest.",
    demo: <ReviewDemo />,
  },
  {
    title: "Understand failed CI",
    body: "When a workflow fails, DevPilot reads the job logs, redacts credentials, and explains what went wrong with the log lines it relied on, checked against the real log.",
    demo: <CiDemo />,
  },
  {
    title: "Ask your codebase",
    body: "Index a repository, then ask how something works. Every answer cites the files and lines it came from, and those citations are checked against the retrieved code before you see them.",
    demo: <AskDemo />,
  },
];

/** The thread from one demo to the next, on the other side of the page. Drawn while scrolling. */
function Thread({ toLeft }: { toLeft: boolean }) {
  return (
    <div aria-hidden className={cn("thread mt-[7px] h-14 lg:h-32", !toLeft && "-scale-x-100")}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="hidden h-full w-full lg:block">
        <path d="M 72 0 C 72 60, 28 40, 28 100" fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" className="stroke-primary" />
      </svg>
      <div className="mx-auto h-full w-0.5 bg-primary lg:hidden" />
    </div>
  );
}

/** What DevPilot does, shown on the hero's pull request: four worked examples joined by one thread. */
export function FollowChange() {
  return (
    <section aria-labelledby="what-it-does" className="overflow-x-clip">
      <div className="mx-auto max-w-6xl px-6 pb-24 pt-24 lg:pb-32 lg:pt-32">
        <h2 id="what-it-does" className="max-w-3xl font-display text-5xl font-normal leading-[1.05] tracking-[-0.015em] lg:text-6xl">
          One pull request, all the way through
        </h2>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">
          The reading order works without an AI key too, from the dependency map alone, and never calls a change safe. Here is the same pull
          request in the rest of DevPilot. The code is made up; the steps are what the product does.
        </p>
        <div className="mt-14 lg:mt-20">
          {STOPS.map(({ title, body, demo }, i) => {
            const demoRight = i % 2 === 0;
            return (
              <div key={title}>
                {i > 0 && <Thread toLeft={!demoRight} />}
                <article className="grid items-center gap-8 lg:grid-cols-12 lg:gap-14">
                  <div className={cn("lg:col-span-5", !demoRight && "lg:order-2")}>
                    <h3 className="text-2xl font-medium tracking-[-0.01em] lg:text-[1.75rem] lg:leading-tight">{title}</h3>
                    <p className="mt-3 leading-relaxed text-muted-foreground lg:text-lg lg:leading-relaxed">{body}</p>
                  </div>
                  <div className={cn("lg:col-span-7", demoRight ? "swing-right" : "swing-left")}>
                    <Demo>{demo}</Demo>
                  </div>
                </article>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
