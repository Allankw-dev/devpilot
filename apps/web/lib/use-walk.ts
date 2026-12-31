import { useLayoutEffect, useRef, type RefObject } from "react";

/** Where an element lies inside `box`, whatever it is doing at the moment: a movement under way doesn't count. */
function placeIn(box: HTMLElement, el: HTMLElement) {
  let [x, y] = [0, 0];
  for (let at: HTMLElement | null = el; at && at !== box; at = at.offsetParent as HTMLElement | null) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y };
}

/**
 * Whatever carries `data-walker="<name>"` inside `box` hops to its new place when a render puts it somewhere else, even under another
 * parent. Who is new pops in. Nothing moves the first time, when the window changed its width, or for people who turned motion off.
 */
export function useWalk(box: RefObject<HTMLElement | null>) {
  const before = useRef<{ width: number; places: Map<string, { x: number; y: number }> }>({ width: 0, places: new Map() });

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const last = before.current;
    const places = new Map<string, { x: number; y: number }>();
    const still =
      last.places.size === 0 ||
      last.width !== el.offsetWidth ||
      typeof el.animate !== "function" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const style = still ? null : getComputedStyle(el);

    for (const walker of el.querySelectorAll<HTMLElement>("[data-walker]")) {
      const name = walker.dataset.walker!;
      const to = placeIn(el, walker);
      places.set(name, to);
      if (!style) continue;
      const from = last.places.get(name);
      const [dx, dy] = from ? [from.x - to.x, from.y - to.y] : [0, 0];
      if (from && Math.abs(dx) + Math.abs(dy) < 1) continue;
      walker.animate(
        from
          ? // Up over the edge of the step, then down onto it.
            [{ translate: `${dx}px ${dy}px` }, { translate: `${dx * 0.45}px ${Math.min(dy, 0) - 14}px`, offset: 0.45 }, { translate: "0px 0px" }]
          : [{ scale: 0.4, opacity: 0 }, { scale: 1, opacity: 1 }],
        { duration: parseFloat(style.getPropertyValue("--time-settle")) || 400, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      );
    }
    before.current = { width: el.offsetWidth, places };
  });
}
