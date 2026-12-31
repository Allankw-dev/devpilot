// Search is by meaning, so results may share no word with the question. When they do, those words are marked in the code.

const PASSED_OVER = new Set(
  "a an and any all are can class code do does file files find for from function get has have how in into is it not of on or our show that the this to was what when where which who why will with you your".split(" "),
);
const LEAST = 3;
const LEAST_STEM = 4;

/** "handled" also finds "handle" and "handler"; "checks" finds "check". */
function stemOf(word: string): string {
  const ending = /(?:ing|ed|(?<!s)s)$/.exec(word)?.[0] ?? "";
  const stem = word.slice(0, word.length - ending.length);
  return stem.length >= LEAST_STEM ? stem : word;
}

/** The words of a question worth marking in code, in lower case. */
export function wordsOf(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  return [...new Set(words.filter((w) => w.length >= LEAST && !PASSED_OVER.has(w)).map(stemOf))];
}

export interface Piece {
  text: string;
  marked: boolean;
}

/** One line of code, cut where a word begins and ends. The pieces together are always the whole line. */
export function markWords(line: string, words: string[]): Piece[] {
  if (words.length === 0) return [{ text: line, marked: false }];
  const pattern = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "giu");
  const pieces: Piece[] = [];
  let done = 0;
  for (const hit of line.matchAll(pattern)) {
    if (hit.index < done) continue;
    let end = hit.index + hit[0].length;
    while (/\p{Ll}/u.test(line[end] ?? "")) end += 1; // to the end of the word: "handl" marks all of "handler", but not the "User" of "loginUser"
    if (hit.index > done) pieces.push({ text: line.slice(done, hit.index), marked: false });
    pieces.push({ text: line.slice(hit.index, end), marked: true });
    done = end;
  }
  if (done < line.length || pieces.length === 0) pieces.push({ text: line.slice(done), marked: false });
  return pieces;
}

const NARROWEST = 0.08;

/**
 * Where each result stands between the closest (0) and the furthest (1). Only the distances between them mean something: a score by itself
 * says little, so it is never shown as a percentage. Results that are nearly alike stay close together instead of filling the width.
 */
export function distances(scores: number[]): number[] {
  if (scores.length === 0) return [];
  const best = Math.max(...scores);
  const width = Math.max(best - Math.min(...scores), NARROWEST);
  return scores.map((s) => (best - s) / width);
}

/** The lines to show, and how many of the found ones are missing because a long piece was cut. A line cut in half is left out. */
export function linesOf(hit: { content: string; start_line: number; end_line: number }): { lines: string[]; missing: number } {
  const lines = hit.content.split("\n");
  const wanted = hit.end_line - hit.start_line + 1;
  if (lines.length < wanted && lines.length > 1) lines.pop();
  return { lines, missing: Math.max(0, wanted - lines.length) };
}

/** "charge, refund, void_charge" as a few names and how many more there are. */
export function shortNames(symbol: string, most = 2): string {
  const names = symbol.split(", ");
  return names.length > most ? `${names.slice(0, most).join(", ")} and ${names.length - most} more` : symbol;
}
