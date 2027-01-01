import type { Metadata } from "next";
import Link from "next/link";
import { ViewTransition } from "react";

import { BriefStory } from "@/components/landing/brief-story";
import { FollowChange } from "@/components/landing/follow-change";
import { HeroScene } from "@/components/landing/hero-scene";
import { Magnetic } from "@/components/landing/magnetic";
import { ScoreBoard } from "@/components/landing/score-board";
import { SmoothScroll } from "@/components/landing/smooth-scroll";
import { SiteFooter, SiteHeader } from "@/components/landing/site-frame";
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
        <SiteHeader />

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
              <Link href="/example" className={cn(buttonVariants({ variant: "outline", size: "md" }), "h-10 border-border bg-transparent px-5 hover:bg-muted")}>
                See an example
              </Link>
            </div>
            <p className="mt-6 text-sm text-muted-foreground">
              The example opens without signing in. Before your own pull request, read{" "}
              <a href={config.guideUrl} className="text-primary underline underline-offset-2">
                Getting started
              </a>
              . Open source under Apache-2.0: you can also run it yourself with Docker Compose.
            </p>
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
              We improved the review’s instructions after seeing 5 false alarms on these same changes. So expect more of them on your own
              code, where pull requests are also bigger and messier, and check every finding yourself. Measured on{" "}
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

      <SiteFooter />
    </div>
  );
}
