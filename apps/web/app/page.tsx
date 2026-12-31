import type { Metadata } from "next";
import Link from "next/link";
import { ViewTransition } from "react";

import { BrandMark } from "@/components/brand-mark";
import { BriefStory } from "@/components/landing/brief-story";
import { FollowChange } from "@/components/landing/follow-change";
import { HeroScene } from "@/components/landing/hero-scene";
import { Magnetic } from "@/components/landing/magnetic";
import { ScoreBoard } from "@/components/landing/score-board";
import { SmoothScroll } from "@/components/landing/smooth-scroll";
import { SystemStatus } from "@/components/system-status";
import { buttonVariants } from "@/components/ui/button";
import { config } from "@/lib/config";
import { reviewScore, site, siteUrl } from "@/lib/site";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: { absolute: site.title },
  description: site.description,
  alternates: siteUrl ? { canonical: "/" } : undefined,
  openGraph: { type: "website", url: "/", siteName: config.productName, title: site.title, description: site.description },
  twitter: { card: "summary_large_image" },
  robots: { index: siteUrl !== null, follow: siteUrl !== null },
  // Proves to Google Search Console that this site is yours. Bing can take the proof over from there.
  verification: { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined },
};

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
      {siteUrl && (
        // The name to show in search results. Escaped, so a name can't close the script.
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: config.productName,
              url: siteUrl.href,
            }).replace(/</g, "\\u003c"),
          }}
        />
      )}
      <SmoothScroll />
      <div className="sidebar-ink relative overflow-clip bg-sidebar">
        <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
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
          <div className="rise relative z-10">
            <h1 className="font-display text-[3.25rem] font-normal leading-[1] tracking-[-0.02em] sm:text-[4rem] lg:text-[4.5rem]">
              {site.headline}
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
              {config.productName} is an open-source code review tool for GitHub. It shows which files in a pull request to read
              first, what the change can break, and where the possible bugs are. Nothing reaches GitHub unless you post it.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Magnetic>
                <Link href="/login" className={cn(buttonVariants({ variant: "primary", size: "md" }), "h-10 px-5")}>
                  Sign in
                </Link>
              </Magnetic>
              <a href={config.guideUrl} className={cn(buttonVariants({ variant: "outline", size: "md" }), "h-10 border-border bg-transparent px-5 hover:bg-muted")}>
                Getting started
              </a>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">Open source under Apache-2.0. You can also run it on your own machine with Docker Compose.</p>
          </div>
          <ViewTransition name="hero-art" share="morph" default="none">
            <HeroScene className="mx-auto w-full max-w-xl" />
          </ViewTransition>
        </section>
      </div>

      <main>
        <BriefStory />

        <FollowChange />

        <section aria-labelledby="review-score" className="sidebar-ink overflow-x-clip bg-sidebar">
          <div className="mx-auto max-w-6xl px-6 py-24 lg:py-32">
            <h2 id="review-score" className="font-display text-5xl font-normal leading-[1.05] tracking-[-0.015em] lg:text-6xl">
              How good are the reviews?
            </h2>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">
              We gave the AI review 30 small example changes, written by us: 20 with one known bug each and 10 with none. Press a key to read
              one.
            </p>
            <ScoreBoard casesUrl={`${config.repoUrl}/blob/main/apps/api/review_score/cases`} />
            <p className="mt-14 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Real pull requests are bigger and messier, so expect less there, and check every finding yourself. Measured on{" "}
              <time dateTime={reviewScore.day}>
                {new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(reviewScore.day))}
              </time>
              .{" "}
              <a href={`${config.repoUrl}/blob/main/docs/REVIEW_SCORE.md`} className="text-primary underline underline-offset-2">
                See every example and result
              </a>
            </p>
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
                <div key={term} className="reveal">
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
