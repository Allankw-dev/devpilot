import type { Severity } from "@/lib/api";

/** The examples behind the review score, copied from docs/REVIEW_SCORE.md. A test fails when the two differ. */
export interface ReviewExample {
  id: string;
  /** What is wrong with the change or, for one without a bug, what it does. */
  about: string;
  result: "caught" | "false alarm" | "no findings";
  finding?: { title: string; severity: Severity };
}

export const REVIEW_EXAMPLES: ReviewExample[] = [
  {
    id: "py-failed-payment-marked-paid",
    about: "The error is caught and logged but the code carries on, so an order whose payment failed is marked as paid and shipped.",
    result: "caught",
    finding: { title: "Order marked as paid when payment capture fails", severity: "high" },
  },
  {
    id: "py-first-page-skipped",
    about: "Pages start at 1, but the offset is page * PAGE_SIZE, so the newest 25 events can never be seen.",
    result: "caught",
    finding: { title: "Incorrect offset calculation skips the most recent events on page 1", severity: "high" },
  },
  {
    id: "py-free-shipping-limit",
    about: "The comparison is > instead of >=, so an order of exactly 50 euros still pays for shipping.",
    result: "caught",
    finding: { title: "Orders of exactly 50 euros are charged standard shipping", severity: "medium" },
  },
  {
    id: "py-missing-owner-check",
    about: "The new endpoint loads an invoice by id without checking that it belongs to the signed-in user's organization, so any customer can download another customer's invoice.",
    result: "caught",
    finding: { title: "Missing authorization check allows users to download any invoice PDF", severity: "high" },
  },
  {
    id: "py-oversold-stock",
    about: "Two buyers can both read the same stock before either saves, so the last item is sold twice and one decrement is lost. It needs a row lock or a conditional update.",
    result: "caught",
    finding: { title: "Race condition allows overselling stock under concurrent requests", severity: "high" },
  },
  {
    id: "py-path-traversal",
    about: "The file name from the URL is joined to the folder without a check, so ../ or an absolute path reads any file the server can.",
    result: "caught",
    finding: { title: "Path traversal vulnerability allows arbitrary file reading", severity: "high" },
  },
  {
    id: "py-query-per-row",
    about: "The assignee is loaded with a separate query for every task, so a board with thousands of tasks makes thousands of queries.",
    result: "caught",
    finding: { title: "N+1 query executed for each task's assignee", severity: "high" },
  },
  {
    id: "py-reset-link-expiry",
    about: "The comparison is the wrong way round: fresh links are refused and expired ones are accepted.",
    result: "caught",
    finding: { title: "Inverted expiration check rejects valid tokens and accepts expired tokens", severity: "high" },
  },
  {
    id: "py-retry-charges-twice",
    about: "A timeout doesn't mean the charge failed. Repeating the request without an idempotency key can charge the customer two or three times.",
    result: "caught",
    finding: { title: "Retrying charge requests on timeout without idempotency risks double charging", severity: "high" },
  },
  {
    id: "py-shared-default-list",
    about: "The default list is created once and appended to, so after one export with totals every later default export also has a total column, and it is added again each time.",
    result: "caught",
    finding: { title: "Mutable default argument and in-place list mutation", severity: "high" },
  },
  {
    id: "py-sql-order-by",
    about: "The sort column and direction come straight from the request and are put into the SQL text, which allows SQL injection.",
    result: "caught",
    finding: { title: "SQL injection vulnerability in ORDER BY clause", severity: "critical" },
  },
  {
    id: "ts-cache-shared-between-orgs",
    about: "The cache key has no organization in it, so the first organization's settings are shown to every other one for five minutes.",
    result: "caught",
    finding: { title: "Cache key missing orgId causes cross-tenant data leakage", severity: "critical" },
  },
  {
    id: "ts-comment-html",
    about: "marked doesn't remove HTML, so a comment with a script or an onerror attribute runs in every reader's browser.",
    result: "caught",
    finding: { title: "Unsanitized HTML rendering allows Cross-Site Scripting (XSS)", severity: "high" },
  },
  {
    id: "ts-foreach-async",
    about: "forEach doesn't wait for async callbacks. The count is saved as 0, and a failed email becomes an unhandled rejection.",
    result: "caught",
    finding: { title: "Array.prototype.forEach does not await async callback execution", severity: "high" },
  },
  {
    id: "ts-missing-await",
    about: "isAdmin is async and is not awaited. A promise is always truthy, so the check never refuses anyone.",
    result: "caught",
    finding: { title: "Missing await on async isAdmin check allows authorization bypass", severity: "high" },
  },
  {
    id: "ts-month-off-by-one",
    about: "The Date constructor counts months from 0, so every due date ends up one month late.",
    result: "caught",
    finding: { title: "JavaScript Date constructor expects 0-indexed month", severity: "high" },
  },
  {
    id: "ts-numbers-sorted-as-text",
    about: "sort() without a comparator compares numbers as text (100 comes before 9), so the median is wrong.",
    result: "caught",
    finding: { title: "Default array sort performs lexicographical comparison on numbers", severity: "high" },
  },
  {
    id: "ts-open-redirect",
    about: "next can be any address, so a crafted sign-in link sends people to an attacker's site right after they sign in.",
    result: "caught",
    finding: { title: "Unvalidated redirect target allows open redirect attacks", severity: "high" },
  },
  {
    id: "ts-timer-left-running",
    about: "The interval is never cleared. Every visit or build change starts another timer that keeps asking after the page is gone, and an old build's answer can replace the new one's.",
    result: "caught",
    finding: { title: "Missing cleanup for setInterval in useEffect", severity: "high" },
  },
  {
    id: "ts-zero-treated-as-missing",
    about: "|| treats 0 as missing, so a customer whose contract says 0 percent gets the default 10 percent discount.",
    result: "caught",
    finding: { title: "Logical OR operator overrides explicit 0% discount with default", severity: "high" },
  },
  {
    id: "ok-py-atomic-stock",
    about: "Refuse reservations when no seats are left",
    result: "no findings",
  },
  {
    id: "ok-py-invite-expiry",
    about: "Invitations expire after seven days",
    result: "no findings",
  },
  {
    id: "ok-py-retry-with-key",
    about: "Retry refunds when the gateway is slow",
    result: "no findings",
  },
  {
    id: "ok-py-shared-helper",
    about: "Move the address formatting into one function",
    result: "no findings",
  },
  {
    id: "ok-py-sort-allowlist",
    about: "Let the supplier list be sorted",
    result: "no findings",
  },
  {
    id: "ok-ts-default-kept-zero",
    about: "Let a team set its own retry count",
    result: "false alarm",
    finding: { title: "retriesLeft throws TypeError if team or settings is null or undefined", severity: "medium" },
  },
  {
    id: "ok-ts-notify-all",
    about: "Tell every reviewer when a document changes",
    result: "false alarm",
    finding: { title: "Reviewer list is not capped at 20 reviewers", severity: "medium" },
  },
  {
    id: "ok-ts-percentile",
    about: "Show the slowest five percent",
    result: "no findings",
  },
  {
    id: "ok-ts-same-site-redirect",
    about: "Go back to the same page after changing the language",
    result: "no findings",
  },
  {
    id: "ok-ts-timer-cleared",
    about: "Keep the relative time on the header up to date",
    result: "no findings",
  },
];
