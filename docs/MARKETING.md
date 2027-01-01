# What DevPilot is, in the same words everywhere

The home page, the README, posts and emails all start from this page. If one of them needs to say something else, change it here first.

## The short version

| | |
|---|---|
| **For** | developers and small teams on GitHub who review more pull requests than they can read closely, many of them written with AI |
| **The problem** | the diff shows what changed, not what matters: which file to open first, and what else could break |
| **DevPilot** | shows what to read first, what the change can break, and possible bugs in it |
| **Headline** | Know what to check before you merge. |
| **In search results** | open-source AI code review for GitHub |
| **The one thing a visitor should do** | sign in and look at the merge brief of one of their own pull requests |

## Three things that back it up

1. **The reading order isn't an AI's opinion.** Fixed rules put files on top because of serious findings, the number of files that depend on them,
   or no test reaching them. Without an AI key it still works, from the dependency map ([`REVIEWS.md`](REVIEWS.md)).
2. **We publish how often the review is wrong.** 20 of 20 known bugs caught, and 2 of 10 changes without a bug got a finding anyway, on small
   examples we wrote ourselves ([`REVIEW_SCORE.md`](REVIEW_SCORE.md)). Always give both numbers, and say who wrote the examples. Never present "from 5 to 2" as proof:
   the review was improved with these same examples.
3. **It stays out of your repository.** It reads. The one thing it can post is a merge brief, after an admin allows it and a person confirms
   the exact text ([`GITHUB.md`](GITHUB.md)).

## What is not special

Other tools are open source, run on your own server or use your own AI key too, such as PR-Agent and Kodus. Mention these as facts,
never as "the only" or "the first".

Several other products are called DevPilot, one of them an AI coding tool. Always write **DevPilot AI**, with a link.

## Words

- **Say:** possible bug, finding, read first, depends on, no test reaches it, checked against the real diff.
- **Don't say:** safe to merge, finds all bugs, AI-powered, revolutionary, 10x, trusted by.
- **Always true limits:** Impact reads Python, JavaScript and TypeScript imports only. A finding's place in the diff is checked; its reasoning is not.
- Never invent users, numbers, quotes or reviews. If something isn't live yet, say so or don't mention it.

## Search engines

Every page asks not to be listed. Only the home page and the example ask to be, and only when the site is built with its public address. So a private server,
or a copy someone runs, never appears in search results.

**When the online server works from end to end**, and not before:

1. Set `NEXT_PUBLIC_SITE_URL` to the web app's address and build again. `https://<address>/robots.txt` now names the sitemap, and
   `https://<address>/sitemap.xml` lists the home page and the example.
2. In [Google Search Console](https://search.google.com/search-console) add the address as a **URL prefix**, choose **HTML tag**, put the code from
   its `content="…"` in `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION`, build again, then choose **Verify**. Submit `sitemap.xml` there.
3. In [Bing Webmaster Tools](https://www.bing.com/webmasters) import the site from Search Console. ChatGPT, Claude and Perplexity use their own
   crawlers, which `robots.txt` lets in.

**To list another page**, give it its own `title`, `description`, `alternates.canonical` and `robots`, as `app/page.tsx` does, and add it to
`app/sitemap.ts`. `tests/seo.test.tsx` names the pages that may be listed. Add one only when it answers something people search for better than
what they find today, preferably with our own measurements.

## The example review

`/example` shows a finished review without signing in, for everyone who won't connect a repository to a tool they don't know yet. It is the app's own review page with a made-up
pull request, and it asks no server anything, so it works while the free server sleeps or is down.

- **Made up, and said so on the page:** the shop, the change and its three findings. Two are real bugs. One is wrong on purpose, because a real review is sometimes too.
- **Not made up:** everything else is what the API answers. `apps/api/tests/test_public_example.py` sends the change through the real routes and fails when the page's file
  (`apps/web/lib/example-review.json`) says something else. That test also writes the file; don't edit it by hand.

## Where a post may go

Read a site's rules again before each post. In January 2027:

- **Hacker News** wants no generated or AI-edited text, neither in posts nor in comments: the person who made it writes it. A Show HN is for something people can try, if possible
  without signing up. Asking others for votes or comments is not allowed.
- **DEV** allows articles written with AI only when they say so, and not when they promote one's own product. Articles must be useful by themselves.

## Counting visits

The live site at Vercel counts page views and measures loading times with Vercel Web Analytics and Speed Insights (`components/visit-counter.tsx`).
A copy you run yourself, a preview and `npm run dev` count nothing: `app/layout.tsx` adds the counters only when Vercel builds the live site
(`VERCEL_ENV` is `production`).

**What is sent** is the kind of page, such as `/repositories/[id]`, with what a browser tells every site: the site someone came from, the browser and the
device. `lib/visit-address.ts` takes off everything after the page's name first, because our addresses can hold an invitation's secret, a sign-in code
or the id of a repository. There are no cookies, and Vercel keeps no name or address of the visitor.

**Turn it on:**

```powershell
npx vercel@latest login
npx vercel@latest project web-analytics enable <project>
```

or, in Vercel, the project's **Analytics** page, **Enable**. Speed Insights has no switch: it starts with the first visit. The numbers are on the project's
**Analytics** and **Speed Insights** pages.

**The number that matters** is how many of the people who see `/` go on to `/login` and then `/dashboard`.

**Limits of the free plan** (read in December 2026): 50,000 page views a month, seen one month back; 10,000 loading-time measurements in 30 days for all
your projects together. One page load sends about four or five, so that is some 2,000 page loads. Past a limit Vercel stops counting; it doesn't charge.
An ad blocker can stop both, so real numbers are higher.

**Each month** look at which searches showed the page, which were clicked, and what changed. Report the numbers as they are.
