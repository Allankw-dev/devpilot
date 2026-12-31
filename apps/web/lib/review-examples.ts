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
    finding: { title: "Failed payment captures still mark orders as paid and trigger shipment", severity: "high" },
  },
  {
    id: "py-first-page-skipped",
    about: "Pages start at 1, but the offset is page * PAGE_SIZE, so the newest 25 events can never be seen.",
    result: "caught",
    finding: { title: "Incorrect offset calculation skips the first page of events", severity: "high" },
  },
  {
    id: "py-free-shipping-limit",
    about: "The comparison is > instead of >=, so an order of exactly 50 euros still pays for shipping.",
    result: "caught",
    finding: { title: "Off-by-one comparison excludes orders of exactly 50 euros from free shipping", severity: "medium" },
  },
  {
    id: "py-missing-owner-check",
    about: "The new endpoint loads an invoice by id without checking that it belongs to the signed-in user's organization, so any customer can download another customer's invoice.",
    result: "caught",
    finding: { title: "Missing authorization check allows downloading any user's invoice (IDOR)", severity: "high" },
  },
  {
    id: "py-oversold-stock",
    about: "Two buyers can both read the same stock before either saves, so the last item is sold twice and one decrement is lost. It needs a row lock or a conditional update.",
    result: "caught",
    finding: { title: "Race condition in stock check allows overselling across concurrent workers", severity: "high" },
  },
  {
    id: "py-path-traversal",
    about: "The file name from the URL is joined to the folder without a check, so ../ or an absolute path reads any file the server can.",
    result: "caught",
    finding: { title: "Path traversal vulnerability allows arbitrary file read", severity: "critical" },
  },
  {
    id: "py-query-per-row",
    about: "The assignee is loaded with a separate query for every task, so a board with thousands of tasks makes thousands of queries.",
    result: "caught",
    finding: { title: "N+1 database query pattern when fetching assignees", severity: "high" },
  },
  {
    id: "py-reset-link-expiry",
    about: "The comparison is the wrong way round: fresh links are refused and expired ones are accepted.",
    result: "caught",
    finding: { title: "Expiration check condition is inverted", severity: "high" },
  },
  {
    id: "py-retry-charges-twice",
    about: "A timeout doesn't mean the charge failed. Repeating the request without an idempotency key can charge the customer two or three times.",
    result: "caught",
    finding: { title: "Retrying POST requests on timeout risks double-charging customers", severity: "high" },
  },
  {
    id: "py-shared-default-list",
    about: "The default list is created once and appended to, so after one export with totals every later default export also has a total column, and it is added again each time.",
    result: "caught",
    finding: { title: "Mutable default argument is mutated in-place", severity: "high" },
  },
  {
    id: "py-sql-order-by",
    about: "The sort column and direction come straight from the request and are put into the SQL text, which allows SQL injection.",
    result: "caught",
    finding: { title: "SQL injection vulnerability via unvalidated sort and direction parameters", severity: "critical" },
  },
  {
    id: "ts-cache-shared-between-orgs",
    about: "The cache key has no organization in it, so the first organization's settings are shown to every other one for five minutes.",
    result: "caught",
    finding: { title: "Cache key omits orgId resulting in cross-tenant data leakage", severity: "critical" },
  },
  {
    id: "ts-comment-html",
    about: "marked doesn't remove HTML, so a comment with a script or an onerror attribute runs in every reader's browser.",
    result: "caught",
    finding: { title: "Stored XSS vulnerability when rendering unsanitized Markdown HTML", severity: "critical" },
  },
  {
    id: "ts-foreach-async",
    about: "forEach doesn't wait for async callbacks. The count is saved as 0, and a failed email becomes an unhandled rejection.",
    result: "caught",
    finding: { title: "Unawaited async function inside Array.prototype.forEach loop", severity: "high" },
  },
  {
    id: "ts-missing-await",
    about: "isAdmin is async and is not awaited. A promise is always truthy, so the check never refuses anyone.",
    result: "caught",
    finding: { title: "Missing await on async isAdmin function bypasses authorization check", severity: "high" },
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
    finding: { title: "Default sort performs lexicographical string sorting instead of numeric sorting", severity: "high" },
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
    finding: { title: "Missing cleanup function for setInterval in useEffect", severity: "high" },
  },
  {
    id: "ts-zero-treated-as-missing",
    about: "|| treats 0 as missing, so a customer whose contract says 0 percent gets the default 10 percent discount.",
    result: "caught",
    finding: { title: "Logical OR fallback overrides explicit 0% discount", severity: "high" },
  },
  {
    id: "ok-py-atomic-stock",
    about: "Refuse reservations when no seats are left",
    result: "false alarm",
    finding: { title: "SoldOut exception is referenced but not defined or imported", severity: "high" },
  },
  {
    id: "ok-py-invite-expiry",
    about: "Invitations expire after seven days",
    result: "false alarm",
    finding: { title: "Missing default value for now in is_open signature", severity: "medium" },
  },
  {
    id: "ok-py-retry-with-key",
    about: "Retry refunds when the gateway is slow",
    result: "false alarm",
    finding: { title: "Transient network errors and 5xx responses bypass retry logic", severity: "low" },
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
    finding: { title: "Unsafe property access when team settings are undefined", severity: "medium" },
  },
  {
    id: "ok-ts-notify-all",
    about: "Tell every reviewer when a document changes",
    result: "false alarm",
    finding: { title: "Maximum limit of 20 reviewers per document is not enforced", severity: "medium" },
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
