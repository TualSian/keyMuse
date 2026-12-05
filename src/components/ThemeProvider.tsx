"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { applyTheme, parsePreference, resolveTheme, THEME_STORAGE_KEY, type ResolvedTheme, type ThemePreference } from "@/lib/theme";
import { IconMonitor, IconMoon, IconSun } from "./icons";

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (p: ThemePreference) => void;
}

const ThemeCtx = createContext<ThemeState | null>(null);

export function useTheme() {
  const c = useContext(ThemeCtx);
  if (!c) throw new Error("useTheme must be used inside <ThemeProvider>");
  return c;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Start from what the inline <head> script already applied, so hydration never flips the theme.
  const [preference, setPref] = useState<ThemePreference>(() => (typeof document === "undefined" ? "dark" : parsePreference(document.documentElement.dataset.themePref)));
  const [resolved, setResolved] = useState<ResolvedTheme>(() => (typeof document === "undefined" ? "dark" : document.documentElement.dataset.theme === "light" ? "light" : "dark"));

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const r = resolveTheme(preference, mq.matches);
      setResolved(r);
      applyTheme(r, preference);
    };
    apply();
    if (preference !== "system") return;
    mq.addEventListener("change", apply); // follow the OS live while on "System"
    return () => mq.removeEventListener("change", apply);
  }, [preference]);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, p);
    } catch {
      /* storage disabled: the choice still applies for this visit */
    }
  }, []);

  return <ThemeCtx.Provider value={{ preference, resolved, setPreference }}>{children}</ThemeCtx.Provider>;
}

const OPTIONS: { value: ThemePreference; label: string; Icon: typeof IconSun }[] = [
  { value: "light", label: "Light theme", Icon: IconSun },
  { value: "dark", label: "Dark theme", Icon: IconMoon },
  { value: "system", label: "Use system theme", Icon: IconMonitor },
];

/** Compact Light / Dark / System switch for the navigation bar. */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <div role="radiogroup" aria-label="Colour theme" className="inline-flex rounded-xl border border-contrast/10 bg-contrast/[0.04] p-0.5" data-testid="theme-toggle">
      {OPTIONS.map(({ value, label, Icon }) => {
        const on = mounted && preference === value;
        return (
          <button
            key={value}
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => setPreference(value)}
            className={`grid h-8 w-8 place-items-center rounded-lg transition ${on ? "bg-muse-500/25 text-muse-300" : "text-slate-400 hover:text-slate-200"}`}
          >
            <Icon size={16} />
          </button>
        );
      })}
    </div>
  );
}
