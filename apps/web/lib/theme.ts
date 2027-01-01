export type Theme = "dark" | "light";

export const THEME_KEY = "devpilot-theme";

/** Runs in <head> before paint: light is the default, a saved choice of dark adds a `dark` class on <html>. */
export const THEME_INIT_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark"){document.documentElement.classList.add("dark")}}catch(e){}`;

export function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

const listeners = new Set<() => void>();

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The theme the page is showing right now. The class on <html> is the source of truth. */
export function currentTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/**
 * Changes the theme the way someone asked for it: the new one opens over the whole page, from the middle of what they pressed. Without
 * support in the browser, or with motion turned off, it changes at once.
 */
export function turnTheme(theme: Theme, pressed?: Element | null): void {
  if (theme === currentTheme()) return;
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return applyTheme(theme);
  const root = document.documentElement;
  const at = pressed?.getBoundingClientRect();
  const x = at ? at.left + at.width / 2 : innerWidth / 2;
  const y = at ? at.top + at.height / 2 : 0;
  root.style.setProperty("--turn-at", `${x}px ${y}px`);
  root.style.setProperty("--turn-to", `${Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)))}px`);
  root.classList.add("theme-turns");
  const done = () => root.classList.remove("theme-turns");
  document.startViewTransition(() => applyTheme(theme)).finished.then(done, done);
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  listeners.forEach((l) => l());
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage can be blocked: the theme still applies for this visit */
  }
}
