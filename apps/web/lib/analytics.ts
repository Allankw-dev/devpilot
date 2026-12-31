import type { AiUsageDetail, Analytics } from "@/lib/api";

/** Everything one UTC day has to say. The AI numbers are null when they couldn't be loaded. */
export interface ActivityDay {
  day: string;
  passed: number;
  failed: number;
  reviews: number;
  ciAnalyses: number;
  ai: { calls: number; failed: number; sent: number; received: number } | null;
}

/** The two reports as one row for each day. A day missing from the AI report had no AI work. */
export function joinDays(activity: Analytics, usage: AiUsageDetail | undefined): ActivityDay[] {
  const ai = new Map(usage?.by_day.map((d) => [d.day, d]));
  return activity.by_day.map((d) => {
    const used = ai.get(d.day);
    return {
      day: d.day,
      passed: d.runs_succeeded,
      failed: d.runs_failed,
      reviews: d.reviews_finished,
      ciAnalyses: d.ci_analyses_finished,
      ai: usage
        ? { calls: used?.provider_calls ?? 0, failed: used?.errors ?? 0, sent: used?.input_tokens ?? 0, received: used?.output_tokens ?? 0 }
        : null,
    };
  });
}

export const isQuiet = (d: ActivityDay): boolean => d.passed + d.failed + d.reviews + d.ciAnalyses + (d.ai?.calls ?? 0) + (d.ai?.failed ?? 0) === 0;

const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const inUtc = (day: string, style: Intl.DateTimeFormatOptions) => asDate(day).toLocaleDateString(undefined, { timeZone: "UTC", ...style });

/** "Tuesday, December 29", as the reader's own language writes it. */
export const longDay = (day: string): string => inUtc(day, { weekday: "long", month: "long", day: "numeric" });
export const shortDay = (day: string): string => inUtc(day, { month: "short", day: "numeric" });

export function isWeekend(day: string): boolean {
  const weekday = asDate(day).getUTCDay();
  return weekday === 0 || weekday === 6;
}

/** The days named under the drawing: each one of a week, otherwise Mondays, five at most. None so close to an edge that it would be cut off. */
export function dayMarks(days: readonly { day: string }[]): { index: number; label: string }[] {
  if (days.length <= 7) return days.map((d, index) => ({ index, label: inUtc(d.day, { weekday: "short" }) }));
  const inside = (index: number) => index >= days.length * 0.05 && index < days.length * 0.92;
  const mondays = days.flatMap((d, index) => (asDate(d.day).getUTCDay() === 1 && inside(index) ? [index] : []));
  const every = Math.ceil(mondays.length / 5);
  return mondays.filter((_, k) => k % every === 0).map((index) => ({ index, label: shortDay(days[index].day) }));
}

export interface Highlight {
  name: string;
  index: number;
  fact: string;
}

const counted = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** The days worth a look: the most of something, the latest one when days are level. A kind that never happened is left out. */
export function highlights(days: readonly ActivityDay[]): Highlight[] {
  const most = (measure: (d: ActivityDay) => number) => {
    let index = -1;
    let value = 0;
    days.forEach((d, i) => {
      if (measure(d) > 0 && measure(d) >= value) [index, value] = [i, measure(d)];
    });
    return { index, value };
  };
  const failures = most((d) => d.failed);
  const work = most((d) => d.reviews + d.ciAnalyses);
  const tokens = most((d) => (d.ai ? d.ai.sent + d.ai.received : 0));
  return [
    { name: "Most failed CI runs", index: failures.index, fact: failures.index < 0 ? "" : `${failures.value.toLocaleString()} of ${counted(failures.value + days[failures.index].passed, "run")}` },
    { name: "Most AI work finished", index: work.index, fact: counted(work.value, "result") },
    { name: "Most tokens", index: tokens.index, fact: shortNumber(tokens.value) },
  ].filter((h) => h.index >= 0);
}

/** 2647886 becomes "2.6M": for a figure whose exact value stands in the table. */
export const shortNumber = (n: number): string => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
