import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HeroArt } from "@/components/hero-art";
import { ART_LABEL, CHANGED_FILE, colored, DEPENDENTS, FINDING } from "@/components/landing/hero-story";
import { momentAt, SCENE_TIME, spring } from "@/components/landing/hero-timeline";

describe("the example", () => {
  it("is told the same way in code, in the finding and to a screen reader", () => {
    const at = CHANGED_FILE.rows.find((row) => row.change === "added")!;
    expect(FINDING.place).toBe(`${CHANGED_FILE.name}:${at.number}`);
    expect(FINDING.reason).toContain(`${DEPENDENTS.length} files`);
    for (const { name, code } of DEPENDENTS) {
      expect(ART_LABEL).toContain(name);
      expect(code[0]).toContain('from "./session"'); // Impact works from imports, so each must really import it
    }
  });

  it.each(CHANGED_FILE.rows.map((row) => row.code).concat(DEPENDENTS.flatMap((file) => file.code)))(
    "coloring keeps the code as it is: %s",
    (line) => {
      expect(colored(line).map((part) => part.text).join("")).toBe(line);
    },
  );

  it("colors words of the language only", () => {
    expect(colored("  const session = await find(id);").filter((part) => part.keyword).map((part) => part.text)).toEqual(["const", "await"]);
    expect(colored("constant(imported)").some((part) => part.keyword)).toBe(false);
  });

  it("is complete in the flat picture", () => {
    const { container } = render(<HeroArt />);
    for (const text of [FINDING.title, FINDING.reason, "session.ts", "billing.ts"]) expect(container.textContent).toContain(text);
  });
});

describe("the timeline", () => {
  const count = DEPENDENTS.length;

  it("starts as the flat file alone", () => {
    const start = momentAt(0, count);
    expect([start.settled, start.change, start.finding]).toEqual([0, 0, 0]);
    expect(start.files.every((file) => file.out === 0 && file.thread === 0 && file.pulse === null && file.lit === 0)).toBe(true);
  });

  it("ends with everything in its place and nothing moving", () => {
    const end = momentAt(SCENE_TIME, count);
    for (const value of [end.settled, end.change, end.finding, ...end.files.flatMap((file) => [file.out, file.thread])]) {
      expect(value).toBeCloseTo(1, 1);
    }
    expect(end.files.every((file) => file.pulse === null && Math.abs(file.push) < 0.01 && file.lit > 0.5)).toBe(true);
  });

  it("tells the story in order: the change, the files, the pulses, the finding", () => {
    const first = (happened: (m: ReturnType<typeof momentAt>) => boolean) => {
      for (let t = 0; t < SCENE_TIME; t += 0.01) if (happened(momentAt(t, count))) return t;
      return Infinity;
    };
    const order = [
      first((m) => m.change > 0.5),
      first((m) => m.files[0].out > 0.5),
      first((m) => m.files[0].pulse !== null),
      first((m) => m.files[count - 1].lit > 0.5),
      first((m) => m.finding > 0.5),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every(Number.isFinite)).toBe(true);
  });

  it("sends the pulses again without undoing the scene", () => {
    const again = momentAt(SCENE_TIME, count, 0.3);
    expect(again.files[0].pulse).not.toBeNull();
    expect(again.files.every((file) => file.out > 0.9 && file.lit > 0.5)).toBe(true);
  });

  it("springs overshoot a little, once", () => {
    const path = Array.from({ length: 300 }, (_, i) => spring(i / 100));
    expect(Math.max(...path)).toBeGreaterThan(1.02);
    expect(Math.max(...path)).toBeLessThan(1.15);
    expect(path.at(-1)).toBeCloseTo(1, 3);
  });
});
