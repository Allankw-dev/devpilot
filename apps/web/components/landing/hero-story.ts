/**
 * What the hero illustration shows, flat (hero-art.tsx) and in 3D (hero-3d.ts): one changed line in session.ts, the four files that
 * import it, and what a review says. An example, and labelled as one for screen readers.
 */
export const ART_SIZE = { width: 560, height: 500 };

export const ART_LABEL =
  "Example: a change to session.ts turns its expiry check the wrong way round. login.ts, users.ts, billing.ts and admin.ts depend on it, and no test reaches it, so DevPilot says to read it first.";

export const INK = {
  panel: "#1A1F25",
  edge: "#2F3842",
  row: "#262D36",
  text: "#D5DBE1",
  quiet: "#7F8B97",
  keyword: "#8FA8FF",
  pale: "#C9D4FF",
  removed: "#F27A72",
  added: "#5BC48E",
  removedRow: "#3B2427",
  addedRow: "#1B3A2C",
  linked: "#33449A",
  thread: "#8FA8FF",
  pulse: "#E9B44C",
  card: "#F4F6F8",
  cardText: "#13171C",
  cardQuiet: "#56606B",
  readFirst: "#8A5207",
  high: "#B3261E",
} as const;

export interface Row {
  number: string;
  code: string;
  change?: "removed" | "added";
}

export const CHANGED_FILE = {
  name: "session.ts",
  box: { x: 0, y: 62, width: 366, height: 312 },
  firstRow: 60, // from the top of the box
  rowHeight: 18,
  rows: [
    { number: "1", code: 'import { db } from "./db";' },
    { number: "2", code: "" },
    { number: "3", code: "export async function readSession(id: string) {" },
    { number: "4", code: "  const session = await db.sessions.find(id);" },
    { number: "5", code: "  if (!session) return null;" },
    { number: "6", code: "  if (session.expires < Date.now()) return null;", change: "removed" },
    { number: "6", code: "  if (session.expires > Date.now()) return null;", change: "added" },
    { number: "7", code: "  return session.user;" },
    { number: "8", code: "}" },
    { number: "9", code: "" },
    { number: "10", code: "export async function endSession(id: string) {" },
    { number: "11", code: "  await db.sessions.remove(id);" },
    { number: "12", code: "}" },
  ] as Row[],
};
export const ADDED_ROW = CHANGED_FILE.rows.findIndex((row) => row.change === "added");

/** The middle of a row, measured from the top of the changed file's box. */
export const rowMiddle = (row: number) => CHANGED_FILE.firstRow + row * CHANGED_FILE.rowHeight;

const IMPORT = 'import { readSession } from "./session";';
export const DEPENDENTS = [
  { name: "login.ts", code: [IMPORT, "", "export async function current(req) {", "  return readSession(req.cookies.id);", "}"] },
  { name: "users.ts", code: [IMPORT, "", "export async function me(req) {", "  return await readSession(req.id);", "}"] },
  { name: "billing.ts", code: [IMPORT, "", "export async function invoices(req) {", "  const me = await readSession(req.id);", "  return me.invoices;"] },
  { name: "admin.ts", code: [IMPORT, "", "export async function isAdmin(req) {", "  const me = await readSession(req.id);", "  return me.admin;"] },
];
/** One dependent file in the flat picture. */
export const TAB = { x: 392, y: 70, width: 168, height: 58, gap: 20 };

export const FINDING = {
  box: { x: 44, y: 396, width: 372, height: 96 },
  badge: "Read first",
  place: "session.ts:6",
  title: "The expiry check is the wrong way round",
  reason: "4 files depend on it, no test reaches it",
  severity: "High",
};

const KEYWORDS = /\b(import|from|export|async|function|const|await|if|return|null)\b/;

/** Splits a line of code into words to print in keyword or plain color. Joined again they are the line. */
export function colored(code: string): { text: string; keyword: boolean }[] {
  return code
    .split(new RegExp(KEYWORDS.source, "g"))
    .filter((text) => text !== "")
    .map((text) => ({ text, keyword: new RegExp(`^${KEYWORDS.source}$`).test(text) }));
}
