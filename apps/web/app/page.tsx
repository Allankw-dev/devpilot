import Link from "next/link";

import { BrandMark } from "@/components/brand-mark";
import { HeroArt } from "@/components/hero-art";
import { SystemStatus } from "@/components/system-status";
import { buttonVariants } from "@/components/ui/button";
import { config } from "@/lib/config";
import { cn } from "@/lib/utils";

const WHAT_IT_DOES = [
  {
    title: "Ask your codebase",
    body: "Index a repository, then ask how something works. Every answer cites the files and lines it came from, and those citations are checked against the retrieved code before you see them.",
  },
  {
    title: "Review pull requests",
    body: "A review reads the diff and the code around it. Each finding quotes the lines it is about, and a quote that isn’t really in the diff is dropped. You decide what to do with it.",
  },
  {
    title: "Understand failed CI",
    body: "When a workflow fails, DevPilot reads the job logs, redacts credentials, and explains what went wrong with the log lines it relied on, checked against the real log.",
  },
];

const HONEST = [
  ["You decide what reaches GitHub", "The only thing it can post is one merge brief comment on a pull request, where an admin allows it and after a person confirms the exact text. It never pushes, merges or re-runs anything."],
  ["Checked, not trusted", "Model output is validated on the server. Citations, file paths and quoted lines must exist in what was actually retrieved."],
  ["Your code, your provider", "Code goes only to the AI provider you configure, and lines that look like credentials are withheld first."],
  ["Untrusted input stays input", "Repository text, pull request descriptions and CI logs are treated as data, never as instructions."],
  ["Scoped to your workspace", "Every query is limited to one organization. Someone in another workspace gets a 404, not a hint."],
  ["Open source", "Apache-2.0. Run it yourself: the database and Redis start with Docker Compose, and there is no paid DevPilot account to buy."],
] as const;

export default function Home() {
  return (
    <div className="min-h-screen">
      <div className="sidebar-ink bg-sidebar">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
          <Link href="/" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8" />
            <span className="whitespace-nowrap text-sm font-semibold">{config.productName}</span>
          </Link>
          <nav aria-label="Site" className="flex items-center gap-1 text-sm">
            <a href={config.docsUrl} className="rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground">
              Docs
            </a>
            <a href={config.repoUrl} className="hidden rounded-md px-3 py-1.5 text-muted-foreground hover:text-foreground sm:block">
              GitHub
            </a>
            <Link href="/login" className="whitespace-nowrap rounded-md bg-primary px-3.5 py-1.5 font-medium text-primary-foreground hover:bg-primary/90">
              Sign in
            </Link>
          </nav>
        </header>

        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-20 pt-10 lg:grid-cols-[1.05fr_1fr] lg:pb-28 lg:pt-16">
          <div className="rise">
            <h1 className="font-display text-[3.25rem] font-normal leading-[1] tracking-[-0.02em] sm:text-[4rem] lg:text-[4.5rem]">
              Understand your code before you change it.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
              {config.productName} indexes your repositories and answers questions about them with citations that are checked against
              the source. It reviews pull requests and explains failed CI runs. Nothing reaches GitHub unless you post it.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login" className={cn(buttonVariants({ variant: "primary", size: "md" }), "h-10 px-5")}>
                Sign in
              </Link>
              <a href={config.guideUrl} className={cn(buttonVariants({ variant: "outline", size: "md" }), "h-10 border-border bg-transparent px-5 hover:bg-muted")}>
                Getting started
              </a>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">Open source under Apache-2.0. You can also run it on your own machine with Docker Compose.</p>
          </div>
          <HeroArt className="mx-auto w-full max-w-xl" />
        </section>
      </div>

      <main>
        <section className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="font-display text-4xl font-normal tracking-tight">What it does</h2>
          <div className="mt-10 grid gap-10 md:grid-cols-3">
            {WHAT_IT_DOES.map((item) => (
              <article key={item.title} className="border-t-2 border-foreground pt-5">
                <h3 className="text-lg font-medium tracking-[-0.005em]">{item.title}</h3>
                <p className="mt-2 leading-relaxed text-muted-foreground">{item.body}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="border-y border-border bg-card">
          <div className="mx-auto max-w-6xl px-6 py-20">
            <h2 className="font-display text-4xl font-normal tracking-tight">Honest by construction</h2>
            <p className="mt-3 max-w-2xl text-muted-foreground">
              A tool that reads your code has to earn trust. The first five are enforced in code and covered by tests.
            </p>
            <dl className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {HONEST.map(([term, desc]) => (
                <div key={term}>
                  <dt className="font-medium">{term}</dt>
                  <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{desc}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-6xl px-6 py-12">
        <div className="flex flex-wrap items-start justify-between gap-8">
          <div className="space-y-2 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{config.productName}</p>
            <p>Open source under the Apache License 2.0.</p>
            <p className="flex gap-4">
              <a className="hover:text-foreground" href={config.docsUrl}>
                Docs
              </a>
              <a className="hover:text-foreground" href={config.repoUrl}>
                GitHub
              </a>
              <a className="hover:text-foreground" href={`${config.repoUrl}/blob/main/SECURITY.md`}>
                Security
              </a>
            </p>
          </div>
          <details className="w-full max-w-xs rounded-lg border border-border bg-card px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">Service status</summary>
            <div className="mt-3">
              <SystemStatus />
            </div>
          </details>
        </div>
      </footer>
    </div>
  );
}
