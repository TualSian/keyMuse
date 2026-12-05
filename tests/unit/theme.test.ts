import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_THEME, parsePreference, resolveTheme, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from "../../src/lib/theme";

/** Execute the real inline <head> script against stubbed browser objects. */
function runInitScript(stored: string | null | Error, systemDark: boolean) {
  const el = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
  const localStorage = {
    getItem: (k: string) => {
      if (stored instanceof Error) throw stored;
      return k === THEME_STORAGE_KEY ? stored : null;
    },
  };
  const window = { matchMedia: (q: string) => ({ matches: q.includes("dark") ? systemDark : !systemDark }) };
  const document = { documentElement: el };
  new Function("localStorage", "window", "document", THEME_INIT_SCRIPT)(localStorage, window, document);
  return { theme: el.dataset.theme, pref: el.dataset.themePref, scheme: el.style.colorScheme };
}

describe("theme preference", () => {
  it("defaults to the dark studio theme and rejects junk", () => {
    assert.equal(DEFAULT_THEME, "dark");
    assert.equal(parsePreference(null), "dark");
    assert.equal(parsePreference("purple"), "dark");
    assert.equal(parsePreference("light"), "light");
    assert.equal(parsePreference("system"), "system");
  });
  it("resolves System from the OS setting", () => {
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("dark", false), "dark");
  });
});

describe("no-flash inline script", () => {
  it("applies a saved Light or Dark choice before paint", () => {
    assert.deepEqual(runInitScript("light", true), { theme: "light", pref: "light", scheme: "light" });
    assert.deepEqual(runInitScript("dark", false), { theme: "dark", pref: "dark", scheme: "dark" });
  });
  it("follows the OS when the preference is System", () => {
    assert.equal(runInitScript("system", false).theme, "light");
    assert.equal(runInitScript("system", true).theme, "dark");
  });
  it("falls back to dark with nothing saved, junk saved, or storage blocked", () => {
    assert.equal(runInitScript(null, false).theme, "dark");
    assert.equal(runInitScript("neon", false).theme, "dark");
    assert.deepEqual(runInitScript(new Error("SecurityError"), false), { theme: "dark", pref: "dark", scheme: undefined });
  });
});
