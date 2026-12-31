import { useEffect, useState } from "react";

/** Which of the parts with these ids someone is reading: the last one whose top has passed the upper third of the window. */
export function useSectionInView(ids: string[]): string | undefined {
  const [current, setCurrent] = useState<string>();
  const key = ids.join(" ");
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = window.innerHeight / 3;
      const passed = key.split(" ").filter((id) => {
        const box = document.getElementById(id)?.getBoundingClientRect();
        return box !== undefined && box.top <= line;
      });
      setCurrent(passed.at(-1));
    };
    const ask = () => {
      frame ||= requestAnimationFrame(measure);
    };
    ask();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", ask);
      window.removeEventListener("resize", ask);
    };
  }, [key]);
  return current;
}
