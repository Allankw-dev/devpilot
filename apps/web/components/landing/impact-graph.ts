import { DEPENDENTS } from "@/components/landing/hero-story";

/** The example repository of the Impact demo: which file imports which. session.ts and its four dependents are the hero's. */
export interface GraphFile {
  name: string;
  imports: string[];
  /** The middle of its left side, in percent of the drawing. */
  x: number;
  y: number;
  test?: boolean;
}

export const FILES: GraphFile[] = [
  { name: "db.ts", imports: [], x: 0, y: 26 },
  { name: "mail.ts", imports: [], x: 0, y: 72 },
  { name: "session.ts", imports: ["db.ts"], x: 35, y: 38 },
  { name: "mail.test.ts", imports: ["mail.ts"], x: 35, y: 92, test: true },
  ...DEPENDENTS.map(({ name }, i) => ({
    name,
    imports: name === "billing.ts" ? ["session.ts", "mail.ts"] : ["session.ts"],
    x: 70,
    y: 8 + i * 25,
  })),
];
export const FILE_WIDTH = 30;

/** Every file that would notice a change to `name`, with how many imports away it is. Tests too. */
export function reach(name: string): Map<string, number> {
  const found = new Map<string, number>();
  let edge = [name];
  for (let away = 1; edge.length > 0; away += 1) {
    edge = FILES.filter((file) => !found.has(file.name) && file.imports.some((from) => edge.includes(from))).map((file) => file.name);
    edge.forEach((file) => found.set(file, away));
  }
  return found;
}

const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);

/** What Impact says about a change to `name`, in words. */
export function describe(name: string): string {
  const reached = [...reach(name)].map(([file, away]) => ({ away, test: FILES.some((f) => f.name === file && f.test) }));
  const dependents = reached.filter((file) => !file.test);
  const direct = dependents.filter((file) => file.away === 1).length;
  const others = dependents.length - direct;
  const who =
    dependents.length === 0
      ? `No file depends on ${name}.`
      : `${files(dependents.length)} ${dependents.length === 1 ? "depends" : "depend"} on ${name}${others > 0 ? `, ${others} of them through another file` : ""}.`;
  return `${who} ${reached.some((file) => file.test) ? "A test reaches it." : "No test reaches it."}`;
}
