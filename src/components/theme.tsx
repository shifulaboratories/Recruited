"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui";

/**
 * Light, dark, or whatever the system says. The tokens already carry both
 * (brand/tokens/tokens.css reads data-theme on <html>); this only remembers the
 * choice in this browser. A display preference, so it has no tool and no
 * column: it's per device, like the system setting it overrides.
 */
export type Theme = "light" | "dark" | "system";
const KEY = "rt-theme";

export function setTheme(t: Theme) {
  try {
    if (t === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // Private mode without storage: the choice lasts for this page only.
  }
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  window.dispatchEvent(new Event("rt:theme"));
}

/** Runs before paint (in <head>), so a saved theme never flashes the other one first. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

function shown(): "light" | "dark" {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** One button: flips to the other of what's showing now. Cmd+K also offers "match the system". */
export function ThemeToggle() {
  const [now, setNow] = useState<"light" | "dark" | null>(null);
  useEffect(() => {
    const sync = () => setNow(shown());
    sync();
    window.addEventListener("rt:theme", sync);
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", sync);
    return () => {
      window.removeEventListener("rt:theme", sync);
      mq.removeEventListener("change", sync);
    };
  }, []);
  const next = now === "dark" ? "light" : "dark";
  return (
    <button type="button" className="tap text-rt-faint hover:text-rt-foreground" onClick={() => setTheme(next)} title={`Switch to ${next}`} aria-label={`Switch to the ${next} theme`}>
      <Icon name={now === "dark" ? "sun" : "moon"} size={14} />
    </button>
  );
}
