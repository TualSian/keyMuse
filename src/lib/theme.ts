// Theme preference logic shared by the no-flicker inline script and the React ThemeProvider.

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "keymuse.theme";
export const DEFAULT_THEME: ThemePreference = "dark"; // the studio look stays the default

export function parsePreference(v: unknown): ThemePreference {
  return v === "light" || v === "dark" || v === "system" ? v : DEFAULT_THEME;
}

export function resolveTheme(pref: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  return pref === "system" ? (systemPrefersDark ? "dark" : "light") : pref;
}

/**
 * Runs in <head> before the page paints: reads the saved preference, resolves "system" with
 * matchMedia, and sets data-theme / color-scheme on <html> so there is no flash of the wrong theme.
 * Kept as a plain string (no imports) and mirrored by parsePreference/resolveTheme above.
 */
export const THEME_INIT_SCRIPT = `(function(){var d=document.documentElement;try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(p!=="light"&&p!=="dark"&&p!=="system")p=${JSON.stringify(
  DEFAULT_THEME,
)};var t=p==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):p;d.dataset.theme=t;d.dataset.themePref=p;d.style.colorScheme=t;}catch(e){d.dataset.theme="dark";d.dataset.themePref="dark";}})();`;

export function applyTheme(resolved: ResolvedTheme, pref: ThemePreference) {
  const d = document.documentElement;
  d.dataset.theme = resolved;
  d.dataset.themePref = pref;
  d.style.colorScheme = resolved;
}
