import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { SiteFooter, SiteHeader } from "@/components/landing/site-frame";
import { Blackout } from "@/components/privacy/blackout";
import { Contents } from "@/components/privacy/contents";
import { config } from "@/lib/config";
import { BROWSER, CHANGED, KEPT, privacy, SERVICES } from "@/lib/privacy";

export const metadata: Metadata = {
  title: "Privacy",
  description: `What ${config.productName} keeps, who can read it, and how to get it deleted.`,
};

const PARTS = [
  ...KEPT.map(({ id, title }) => ({ id, title })),
  { id: "services", title: "Who else is involved" },
  { id: "browser", title: "In your browser" },
  { id: "rights", title: "What you can ask for" },
];
const SECTION = "landing-spot border-t border-border py-9 first:border-t-0 first:pt-0";
const LINK = "text-primary underline underline-offset-2";

export default function PrivacyPage() {
  if (!privacy) notFound(); // a copy whose owner hasn't said who they are
  const { operator, contact } = privacy;
  return (
    <div className="min-h-screen">
      <div className="sidebar-ink bg-sidebar">
        <SiteHeader />
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-6 pb-16 pt-8 lg:grid-cols-[1.15fr_1fr] lg:pb-20 lg:pt-12">
          <div className="rise">
            <h1 className="font-display text-5xl font-normal leading-[1.02] tracking-[-0.02em] sm:text-6xl">What we keep, who can read it, and how it goes away</h1>
            <ul className="mt-7 max-w-xl space-y-3 text-lg leading-relaxed text-muted-foreground">
              <li>Nothing is sold, and there are no ads.</li>
              <li>We use your code to answer you, and for nothing else.</li>
              <li>{operator} runs this site and could read its database. Don’t connect code you aren’t allowed to share.</li>
              <li>Deleting a workspace deletes what is in it.</li>
            </ul>
          </div>
          <Blackout />
        </section>
      </div>

      <main className="mx-auto grid max-w-6xl gap-x-14 gap-y-10 px-6 py-14 lg:grid-cols-[13rem_minmax(0,1fr)] lg:py-20">
        <Contents parts={PARTS} />
        <div>
          {KEPT.map(({ id, title, what, who, gone }) => (
            <section key={id} id={id} className={SECTION}>
              <h2 className="font-display text-3xl font-normal tracking-tight">{title}</h2>
              <p className="mt-3 max-w-[68ch] leading-relaxed">{what}</p>
              <dl className="mt-5 grid gap-x-10 gap-y-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="font-medium">Who can read it</dt>
                  <dd className="mt-1 leading-relaxed text-muted-foreground">{who}</dd>
                </div>
                <div>
                  <dt className="font-medium">How it goes away</dt>
                  <dd className="mt-1 leading-relaxed text-muted-foreground">{gone}</dd>
                </div>
              </dl>
            </section>
          ))}

          <section id="services" className={SECTION}>
            <h2 className="font-display text-3xl font-normal tracking-tight">Who else is involved</h2>
            <p className="mt-3 max-w-[68ch] leading-relaxed">
              These services do part of the work, each under its own rules. On Google’s free tier, Google may use what Gemini receives to improve its products, and people may read it. Use a paid key
              for private code.
            </p>
            <dl className="mt-5 divide-y divide-border rounded-md border border-border text-sm">
              {SERVICES.map(({ name, does, where }) => (
                <div key={name} className="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)_12rem]">
                  <dt className="font-medium">{name}</dt>
                  <dd>{does}</dd>
                  <dd className="text-muted-foreground">{where}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="browser" className={SECTION}>
            <h2 className="font-display text-3xl font-normal tracking-tight">In your browser</h2>
            <p className="mt-3 max-w-[68ch] leading-relaxed">Nothing here follows you to other sites. Your browser keeps:</p>
            <ul className="mt-3 max-w-[68ch] list-disc space-y-1.5 pl-5 text-muted-foreground marker:text-border-strong">
              {BROWSER.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          <section id="rights" className={SECTION}>
            <h2 className="font-display text-3xl font-normal tracking-tight">What you can ask for</h2>
            <div className="mt-3 max-w-[68ch] space-y-4 leading-relaxed">
              <p>
                To delete a workspace, its owner opens <strong className="font-medium">Settings</strong> and chooses <strong className="font-medium">Delete workspace</strong>. It is gone at once, and after 6
                hours it can’t be brought back from the database’s history either.
              </p>
              <p>
                To delete your account, choose <strong className="font-medium">Delete account</strong> there. You can also ask what is kept about you, have it corrected, or get a copy, and ask for help
                if the button doesn’t work. Write to{" "}
                <a href={contact.href} className={LINK}>
                  {contact.label}
                </a>
                . Don’t send passwords or keys.
              </p>
              <p>We keep these things to do what you ask of {config.productName}, and crash reports and counts to keep it working. You can also complain to the data protection authority where you live.</p>
              <p className="text-sm text-muted-foreground">
                Last changed <time dateTime={CHANGED}>{new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(CHANGED))}</time>.{" "}
                <a href={`${config.repoUrl}/commits/main/apps/web/lib/privacy.ts`} className={LINK}>
                  See every change
                </a>
              </p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
