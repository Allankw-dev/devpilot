import { config } from "@/lib/config";

/**
 * The public address search engines should list, or null. Only the site its owner wants found sets it: without
 * it every page asks not to be listed, so a private or self-hosted copy never shows up beside the real one.
 */
function readSiteUrl(value: string | undefined): URL | null {
  if (!value) return null;
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol !== "https:" || url.href !== `${url.origin}/`) {
    throw new Error("NEXT_PUBLIC_SITE_URL must be the site's https address without a path, such as https://devpilot.example");
  }
  return url;
}

export const siteUrl = readSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);

export const site = {
  title: `${config.productName}: open-source AI code review for GitHub`,
  headline: "Know what to check before you merge.",
  description:
    "See which files in a pull request to read first, what the change can break, and where the possible bugs are. Open source, with your own AI key.",
} as const;

/** The result in docs/REVIEW_SCORE.md; a test fails when the two differ. */
export const reviewScore = {
  bugsCaught: "20 of 20",
  falseAlarms: "2 of 10",
  day: "2027-01-01",
} as const;
