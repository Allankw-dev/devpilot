import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BrandMark } from "@/components/brand-mark";

const file = (name: string) => readFileSync(join(process.cwd(), "app", name));
const shape = (svg: Element) => ({
  box: svg.getAttribute("viewBox"),
  corner: svg.querySelector("rect")?.getAttribute("rx"),
  arrow: svg.querySelector("path")?.getAttribute("d"),
});

describe("the browser tab icon", () => {
  it("is the same mark as in the app", () => {
    const { container } = render(<BrandMark />);
    const icon = new DOMParser().parseFromString(file("icon.svg").toString("utf8"), "image/svg+xml").documentElement;
    expect(shape(icon)).toEqual(shape(container.querySelector("svg")!));
    expect(shape(icon).arrow).toBeTruthy();
  });

  it("has a favicon.ico for whatever asks for that address directly", () => {
    const ico = file("favicon.ico");
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0]); // an icon file
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16]);
    expect(sizes).toEqual([16, 32, 48]);
  });
});
