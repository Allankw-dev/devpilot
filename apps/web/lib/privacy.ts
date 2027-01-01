import { siteUrl } from "@/lib/site";

/**
 * What the live site keeps about people, for `/privacy`. It describes that site and the services it runs on, so the page exists only where its
 * owner names themselves and a way to reach them. A copy on another server needs a text of its own (docs/PRIVACY.md).
 *
 * `apps/api/tests/test_privacy_page.py` fails when the database has a table that no entry here answers for.
 */
function readContact(value: string | undefined): { href: string; label: string } | null {
  if (!value) return null;
  if (/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(value)) return { href: `mailto:${value}`, label: value };
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== "https:") throw new Error("NEXT_PUBLIC_PRIVACY_CONTACT must be an email address or an https address");
  return { href: url.href, label: url.host + url.pathname.replace(/\/$/, "") };
}

const contact = readContact(process.env.NEXT_PUBLIC_PRIVACY_CONTACT);
const operator = process.env.NEXT_PUBLIC_SITE_OPERATOR?.trim();

export const privacy = siteUrl && contact && operator ? { operator, contact } : null;

export const CHANGED = "2027-01-01";

export interface Kept {
  id: string;
  title: string;
  what: string;
  who: string;
  gone: string;
}

export const KEPT: readonly Kept[] = [
  {
    id: "account",
    title: "Your account",
    what: "Your email address, and your name if GitHub or you gave one. Which workspaces and teams you are in, and your role there. When someone invites you, your address is kept with the invitation.",
    who: "The people in your workspaces see your name and address. Supabase runs the sign-in and also keeps the IP address of each session.",
    gone: "When you choose Delete account under Settings: here, at Supabase, and with it the workspaces nobody else is in. For 7 days a number without a name stays, so that an old sign-in can’t bring the account back.",
  },
  {
    id: "github",
    title: "What GitHub tells",
    what: "For the repositories you choose: their names and descriptions, the titles, authors and states of pull requests and issues, the first line and author of commits, and how CI runs ended. Not the texts of pull requests and issues. A note that an event from GitHub arrived is kept for 7 days.",
    who: "Everyone in the workspace.",
    gone: "When you take a repository out of the app on GitHub, or disconnect the account under Integrations. If the server sleeps and misses the news, at the next sync.",
  },
  {
    id: "code",
    title: "Your code",
    what: "Only after someone indexes a repository: its text in pieces, numbers that stand for the meaning of each piece, and which file imports which. Files such as .env and lines that look like passwords are left out.",
    who: "Members, admins and owners of the workspace. Viewers can’t open code.",
    gone: "Together with the repository, as above. Nothing is kept of a file you only open to read.",
  },
  {
    id: "results",
    title: "Reviews and explanations",
    what: "The summary and findings of a review, and the explanation of a failed CI run with the few log lines it rests on. These can quote your code. Not the changes or logs themselves. Plans and drafts aren’t kept, only that they ran: who, when, and on which file or issue.",
    who: "Everyone in the workspace.",
    gone: "With the repository. The list of plans and drafts stays until the workspace is deleted.",
  },
  {
    id: "questions",
    title: "Questions to the assistant",
    what: "What you ask, the answers, and the places in your code they point to.",
    who: "Only you, not even the admins of your workspace.",
    gone: "When you delete the conversation, or when the workspace is deleted. Leaving a workspace doesn’t delete them.",
  },
  {
    id: "keys",
    title: "Your AI key",
    what: "The key itself, encrypted, with the provider, the model and the day it was saved.",
    who: "Nobody can read it again in the app. The server decrypts it only to call that provider.",
    gone: "When an admin removes it under Integrations.",
  },
  {
    id: "history",
    title: "Who did what",
    what: "An audit log of changes such as invitations, roles, connections and started reviews, with the addresses of the people concerned. How many AI requests and tokens each person used. Counters that stop too many requests.",
    who: "Admins and owners read the audit log. Everyone in the workspace sees its AI use.",
    gone: "When the workspace is deleted. Your name and address go with your account.",
  },
  {
    id: "visits",
    title: "Your visit",
    what: "Which kind of page was opened, from which site, country, browser and device, without cookies. A page’s address is reduced first, so it holds no names or ids. When something crashes: where in DevPilot’s code, and the name of your browser. The server’s own log holds the time and address of each request, without what was sent.",
    who: "Whoever runs this site. Vercel and Render also see your IP address, as every web server does.",
    gone: "The server’s log after 7 days and crash reports after 30. Visits are only kept as counts.",
  },
];

/** Where things are, and what for. Read on the services' own pages in January 2027. */
export const SERVICES: readonly { name: string; does: string; where: string }[] = [
  { name: "Vercel", does: "sends you the website and counts visits", where: "worldwide, the server part in Frankfurt" },
  { name: "Render", does: "runs the server that reads GitHub and talks to the AI", where: "Frankfurt" },
  { name: "Neon", does: "holds the database, and can bring back the last 6 hours", where: "Frankfurt" },
  { name: "Supabase", does: "signs you in", where: "see its own policy" },
  { name: "Sentry", does: "receives crash reports, without names, addresses or code", where: "European Union" },
  { name: "GitHub", does: "is asked for the repositories you chose", where: "see its own policy" },
  {
    name: "Your AI provider",
    does: "receives the code, changes, log lines and questions that an answer needs, and only from a workspace with a key of its own",
    where: "the provider whose key you add",
  },
];

/** What a browser keeps, all of it needed for the site to work. */
export const BROWSER: readonly string[] = [
  "the cookies that keep you signed in",
  "light or dark, the workspace you last opened, and whether the sidebar is folded",
  "the secret of an invitation link, for a day at most, until you have joined",
];
