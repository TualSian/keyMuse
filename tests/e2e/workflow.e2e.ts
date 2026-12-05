// Browser-level end-to-end test of the primary KeyMuse workflow, driving the REAL production build
// in an installed Chrome/Edge via playwright-core.
//
// What is real: the app code, getUserMedia, AudioWorklet capture, DSP, Next.js API route,
// validation and rendering. What is substituted (and labelled as such):
//   • the microphone → Chrome's --use-file-for-fake-audio-capture plays a synthetic WAV into
//     getUserMedia (manual testing with a real microphone is still required);
//   • Gemini → in the "mock" pass, a local mock of the generateContent/models.get endpoints
//     (GEMINI_API_BASE_URL). The "offline" pass runs with no key at all.
//
// Usage: npm run build && npm run test:e2e      (CHROME_PATH=... to pick a browser)

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join, resolve } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { analyzeMelody } from "../../src/lib/audio/analyze";
import { nameToMidi } from "../../src/lib/music/notes";
import { hum, pluck } from "../helpers/synth";

const ROOT = resolve(__dirname, "../..");
const OUT = join(ROOT, "test-results", "e2e");
mkdirSync(OUT, { recursive: true });
const APP_PORT = 3217;
const MOCK_PORT = 3218;
const BASE = `http://127.0.0.1:${APP_PORT}`;
const TWINKLE = ["C4", "C4", "G4", "G4", "A4", "A4", "G4"];

const results: { step: string; ok: boolean; detail?: string }[] = [];
function record(step: string, ok: boolean, detail?: string) {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? `  — ${detail}` : ""}`);
}

function findBrowser(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean) as string[];
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) throw new Error("No Chrome/Edge found — set CHROME_PATH.");
  return hit;
}

function writeWav(path: string, samples: Float32Array, sr: number) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2));
  writeFileSync(path, buf);
}

// ---- mock Gemini (schema-shaped answers; includes deliberate junk to exercise validation) ----
function startMockGemini(): Promise<Server> {
  const answer = (prompt: string) => {
    if (prompt.includes("Task: Suggest exactly 3"))
      return {
        insight: "MOCK insight: the tune climbs a fifth and settles back on G.",
        progressions: [
          { name: "Nursery Classic", chords: ["C", "C", "F", "C"], mood: "Gentle", explanation: "MOCK: primary chords.", difficulty: "beginner", voicing_tip: "Use open shapes." },
          { name: "Borrowed Glow", chords: ["C", "Bb", "F", "G"], mood: "Warm", explanation: "MOCK: Bb is borrowed from C minor.", difficulty: "intermediate", voicing_tip: "Barre at fret 1." },
          { name: "Jazzy Lift", chords: ["Cmaj9", "Am7", "Dm7", "G7"], mood: "Smooth", explanation: "MOCK: sevenths.", difficulty: "intermediate", voicing_tip: "Shell voicings." },
        ],
      };
    if (prompt.includes("Task: Continue"))
      return { original: [], continuation: ["F4", "F#4", "E4", "E4", "D4", "D4", "C4"], rhythm_beats: [1, 1, 1, 1, 1, 1, 2], explanation: "MOCK: answers the phrase and walks down to C.", techniques: ["answer phrase", "stepwise descent"] };
    if (prompt.includes("The user asks"))
      return { title: "MOCK: Why C major", answer: "MOCK paragraph one.\n\nMOCK paragraph two.", examples: ["C4 → G4 is a perfect fifth"], follow_ups: ["Why does G work here?"] };
    if (prompt.includes("practice plan"))
      return { recommended_bpm: 72, difficulty: "beginner", goal: "MOCK goal", steps: [{ title: "Warm up", detail: "MOCK", minutes: 3 }, { title: "Chunk it", detail: "MOCK", minutes: 5 }], focus_transitions: [{ from: "C4", to: "G4", tip: "MOCK leap" }], exercises: ["MOCK exercise"] };
    if (prompt.includes("Task: Interpret"))
      return { character: "MOCK: bright and childlike.", structure: "MOCK: rising fifth, then a stepwise arch.", direction: ["MOCK idea 1", "MOCK idea 2", "MOCK idea 3"], genre_fit: ["lullaby"], title_ideas: ["Little Star"] };
    return {};
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET" && req.url?.startsWith("/v1beta/models/")) {
        res.end(JSON.stringify({ name: "models/gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen (MOCK)", supportedGenerationMethods: ["generateContent"] }));
        return;
      }
      if (req.method === "POST" && req.url?.includes(":generateContent")) {
        if (req.headers["x-goog-api-key"] !== "e2e-fake-key") {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: { message: "API key not valid" } }));
          return;
        }
        const j = JSON.parse(body);
        const prompt = j.contents?.[0]?.parts?.[0]?.text ?? "";
        res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer(prompt)) }] }, finishReason: "STOP" }], modelVersion: "gemini-4-hydrogen" }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
  });
  return new Promise((r) => server.listen(MOCK_PORT, "127.0.0.1", () => r(server)));
}

async function startApp(env: Record<string, string>): Promise<ChildProcess> {
  const child = spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(APP_PORT), "-H", "127.0.0.1"], {
    cwd: ROOT,
    env: { ...process.env, NEXT_DIST_DIR: process.env.NEXT_DIST_DIR ?? ".next", GEMINI_API_KEY: "", GEMINI_MODEL: "", GEMINI_API_BASE_URL: "", ...env },
    stdio: "pipe",
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).ok) return child;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("Next server did not start");
}

async function launch(wav: string): Promise<Browser> {
  return chromium.launch({
    executablePath: findBrowser(),
    headless: true,
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`],
  });
}

const AXE_PATH = require.resolve("axe-core/axe.min.js");

/** WCAG 2 A/AA scan with axe-core; only serious/critical findings fail the check. */
async function axeScan(page: Page, label: string) {
  await page.addScriptTag({ path: AXE_PATH });
  const violations = (await page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run: (d: Document, o: object) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }> } }).axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] },
    });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(" ") }));
  })) as { id: string; impact: string; nodes: number; sample?: string }[];
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  record(`a11y ${label}: no serious/critical WCAG A/AA issues (axe)`, serious.length === 0, serious.map((v) => `${v.id}×${v.nodes} e.g. ${v.sample}`).join("; ").slice(0, 400));
}

async function setTheme(page: Page, name: "Light theme" | "Dark theme" | "Use system theme") {
  await page.getByTestId("theme-toggle").getByRole("radio", { name }).click();
  await page.waitForTimeout(150);
  return page.evaluate(() => document.documentElement.dataset.theme);
}

/** Longest-common-subsequence similarity of two note sequences (0..1). */
function similarity(a: string[], b: string[]): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length] / Math.max(a.length, b.length, 1);
}

async function vocalChecks(page: Page, pass: string) {
  const panel = page.getByTestId("arrangement-panel").first();
  await panel.scrollIntoViewIfNeeded();
  await panel.getByRole("radio", { name: /Vocal/ }).click();
  await page.getByTestId("vocal-rendered").waitFor({ timeout: 20000 });
  record(`${pass}: vocal harmoniser renders 2 harmony tracks from the recording`, (await page.locator("[data-testid^=lane-]").count()) === 3, (await page.getByTestId("vocal-rendered").textContent()) ?? "");
  // the rendered harmony audio must actually sing the planned harmony notes
  const vocal = (await page.evaluate(() => (window as unknown as { __KEYMUSE_VOCAL__?: unknown }).__KEYMUSE_VOCAL__)) as { sampleRate: number; voice1: string[]; voice2: string[]; h1: number[]; h2: number[] } | undefined;
  if (vocal) {
    for (const [i, plan, audio] of [
      [1, vocal.voice1, vocal.h1],
      [2, vocal.voice2, vocal.h2],
    ] as const) {
      const heard = analyzeMelody(Float32Array.from(audio), vocal.sampleRate).notes.map((n) => n.name);
      // compare pitches, not spellings (the plan writes Bb4 over a Bb chord; the detector says A#4)
      const sim = similarity(plan.map((x) => String(nameToMidi(x))), heard.map((x) => String(nameToMidi(x))));
      record(`${pass}: harmony ${i} audio sings its planned notes (pitch-shift check)`, sim >= 0.85, `planned ${plan.join(" ")} · detected ${heard.join(" ")} · ${(sim * 100).toFixed(0)}%`);
    }
  } else record(`${pass}: harmony audio available to the test hook`, false);
  // comparison presets, solo & mixer
  await panel.getByRole("button", { name: "Solo Harmony 1 (above)" }).click();
  record(`${pass}: vocal solo button toggles active track`, (await panel.getByRole("button", { name: "Solo Harmony 1 (above)" }).getAttribute("aria-pressed")) === "true");
  await panel.getByRole("button", { name: "Solo Harmony 1 (above)" }).click();
  await panel.getByRole("button", { name: "Original only" }).click();
  const sw = async () => panel.getByRole("switch").evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked")));
  record(`${pass}: "Original only" mutes both harmonies`, (await sw()).join() === "true,false,false", (await sw()).join());
  await panel.getByRole("button", { name: "Full harmony" }).click();
  record(`${pass}: "Full harmony" enables all three tracks`, (await sw()).join() === "true,true,true");
  await panel.getByRole("slider", { name: /Harmony 1 \(above\) volume/ }).fill("40");
  record(`${pass}: harmony volume slider adjusts`, (await panel.getByRole("slider", { name: /Harmony 1 \(above\) volume/ }).inputValue()) === "40");
  // transport
  await page.getByTestId("vocal-play").click();
  await page.waitForTimeout(700);
  const playingLabel = await page.getByTestId("vocal-play").textContent();
  await page.getByTestId("vocal-play").click(); // pause
  const pausedLabel = await page.getByTestId("vocal-play").textContent();
  record(`${pass}: arrangement plays, pauses and offers resume`, /Pause/.test(playingLabel ?? "") && /Resume/.test(pausedLabel ?? ""), `${playingLabel} → ${pausedLabel}`);
  await panel.getByRole("button", { name: "Stop and rewind" }).click();
  // downloads
  const [wav] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-wav").click()]);
  const wb = readFileSync((await wav.path())!);
  const ch = wb.readUInt16LE(22);
  const secs = wb.readUInt32LE(40) / (wb.readUInt32LE(24) * ch * 2);
  record(`${pass}: harmonised mix downloads as a stereo WAV`, wb.toString("ascii", 0, 4) === "RIFF" && ch === 2 && secs > 3, `${wav.suggestedFilename()} · ${secs.toFixed(1)} s`);
  const [mid] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-midi").click()]);
  const mb = readFileSync((await mid.path())!);
  record(`${pass}: arrangement exports as a MIDI file`, mb.toString("ascii", 0, 4) === "MThd" && mb.readUInt16BE(10) === 5, `${mid.suggestedFilename()} · ${mb.readUInt16BE(10)} tracks`);
  // piano & guitar arrangements keep the same progression
  await panel.getByRole("radio", { name: /Piano/ }).click();
  record(`${pass}: piano arrangement shows a voicing per chord`, (await page.getByTestId("piano-arrangement").getByRole("button", { name: /^Play .*\(/ }).count()) >= 4);
  await panel.getByRole("radio", { name: /Guitar/ }).click();
  const checked = await panel.getByRole("radio").evaluateAll((els) => els.map((e) => `${e.textContent?.trim()}=${e.getAttribute("aria-checked")}`));
  record(`${pass}: arrangement selector marks only the active instrument`, checked.join(",") === "Vocal=false,Piano=false,Guitar=true", checked.join(", "));
  const fingered = await page.getByTestId("guitar-arrangement").locator("svg text").filter({ hasText: /^[1-4]$/ }).count();
  record(`${pass}: guitar arrangement shows diagrams with suggested fingers`, fingered >= 4, `${fingered} finger labels`);
}

function watchErrors(page: Page, label: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // 503s are the expected "Gemini unavailable" answers in the offline pass
    if (m.type() === "error" && !/Failed to load resource.*(503|502)/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  page.on("response", (r) => {
    if (r.status() === 404) errors.push(`404: ${r.url()}`);
  });
  return () => record(`${label}: no browser console errors`, errors.length === 0, errors.slice(0, 3).join(" | "));
}

async function primaryFlow(pass: "offline" | "mock", humWav: string) {
  const browser = await launch(humWav);
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.addInitScript(() => ((window as unknown as { __KEYMUSE_CAPTURE__: unknown }).__KEYMUSE_CAPTURE__ = true));
  const checkErrors = watchErrors(page, pass);
  try {
    await page.goto(BASE);
    await page.getByRole("button", { name: /Start Humming/i }).waitFor();
    if (pass === "offline") await page.screenshot({ path: join(OUT, "01-home.png") });

    // 1–4: Start Humming → mic → record (fake capture plays the WAV) → stop
    await page.getByRole("button", { name: /Start Humming/i }).click();
    await page.waitForURL(/\/analyze/);
    await page.getByTestId("recorder-status").filter({ hasText: /Recording/ }).waitFor({ timeout: 8000 });
    record(`${pass}: microphone recording starts from "Start Humming"`, true);
    await page.waitForTimeout(5200);
    await page.getByRole("button", { name: "Stop recording" }).click();

    // 5–6: detected notes + key
    await page.getByTestId("key-card").waitFor({ timeout: 15000 });
    const cap = (await page.evaluate(() => (window as unknown as { __KEYMUSE_CAPTURE__: unknown }).__KEYMUSE_CAPTURE__)) as { samples: number[]; sampleRate: number } | true;
    if (cap !== true) writeWav(join(OUT, `captured-${pass}.wav`), Float32Array.from(cap.samples), cap.sampleRate);
    const chips = await page.getByRole("list", { name: "Detected notes" }).locator("li > span:first-child").allTextContents();
    record(`${pass}: detected notes`, chips.join(" ") === TWINKLE.join(" "), `got "${chips.join(" ")}"`);
    const keyText = (await page.getByTestId("key-name").textContent())?.replace(/\s+/g, " ").trim();
    record(`${pass}: estimated key`, /C\s*major/.test(keyText ?? ""), keyText ?? "");
    const theoryCards = await page.getByTestId("progression-card").count();
    record(`${pass}: three theory-engine progressions on the analyzer`, theoryCards === 3, `${theoryCards}`);
    await page.getByText(/Why C major\?/).click();
    if (pass === "offline") await page.screenshot({ path: join(OUT, "02-analyzer.png"), fullPage: true });
    await page.getByRole("button", { name: /Sounds right/ }).click();
    record(`${pass}: key can be confirmed`, await page.getByText("✓ Confirmed by you").isVisible());
    if (pass === "offline") {
      // interactive piano roll note edit + undo
      await page.locator('svg[aria-label="Piano roll of detected notes"] g[style*="cursor: pointer"]').first().click();
      await page.getByTestId("note-editor").waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "Raise note by one semitone" }).click();
      const raised = await page.getByRole("list", { name: "Detected notes" }).locator("li > span:first-child").first().textContent();
      await page.getByRole("button", { name: "Undo edit" }).click();
      const undone = await page.getByRole("list", { name: "Detected notes" }).locator("li > span:first-child").first().textContent();
      record("offline: interactive piano roll edits note pitch and Undo restores it", raised === "C#4" && undone === "C4", `${raised} → ${undone}`);
      // inline arrangement chord slot editor
      const arrPanel = page.getByTestId("arrangement-panel").first();
      await arrPanel.locator('button[title^="Click to change chord 1"]').click();
      await page.getByTestId("chord-editor").waitFor({ timeout: 5000 });
      await page.getByTestId("chord-editor").getByRole("button", { name: /^Am\s/ }).click();
      const customTitle = (await arrPanel.locator("#arrangement-title").textContent()) ?? "";
      record("offline: inline chord editor replaces chord slot", customTitle.includes("(custom)"), customTitle);
    }

    // 7–8: Generate Chords → Studio
    await page.getByRole("button", { name: "Generate Chords" }).click();
    await page.waitForURL(/\/studio/);
    const chords = page.locator("#chords");
    await chords.getByTestId("source-badge").waitFor({ timeout: 30000 });
    const badge = await chords.getByTestId("source-badge").textContent();
    const n = await chords.getByTestId("progression-card").count();
    record(`${pass}: three harmonisations in the Studio`, n === 3, `${n} cards`);
    record(`${pass}: harmonisation source labelled`, pass === "mock" ? /Generated by Gemini · gemini-4-hydrogen/.test(badge ?? "") : /Offline theory engine/.test(badge ?? ""), badge ?? "");
    if (pass === "mock") {
      const romans = await chords.getByTestId("progression-card").nth(2).getByRole("listitem").allTextContents();
      record("mock: unsupported 'Cmaj9' simplified and Roman numerals computed", romans[0]?.includes("Cmaj7") && romans[0]?.includes("Imaj7"), romans.join(" | "));
      record("mock: borrowed chord flagged", await chords.getByText(/from outside the key/).first().isVisible());
    }

    // arrangement: select a different progression, then Vocal / Piano / Guitar
    await chords.getByTestId("progression-card").nth(1).getByRole("button", { name: "Use this progression" }).click();
    const chosen = (await chords.getByTestId("progression-card").nth(1).locator("h3").textContent())?.trim() ?? "";
    record(`${pass}: chosen progression drives the arrangement panel`, ((await page.locator("#arrangement-title").first().textContent()) ?? "").includes(chosen), chosen);
    await vocalChecks(page, pass);
    if (pass === "offline") await page.screenshot({ path: join(OUT, "05-arrangement.png"), fullPage: false });
    await page.reload();
    await page.locator("#arrangement-title").first().waitFor({ timeout: 15000 });
    record(`${pass}: selection and arrangement persist across reload`, ((await page.locator("#arrangement-title").first().textContent()) ?? "").includes(chosen) && (await page.getByTestId("guitar-arrangement").count()) > 0);
    await page.getByTestId("arrangement-panel").first().getByRole("radio", { name: /Vocal/ }).click();
    await page.getByTestId("vocal-rendered").waitFor({ timeout: 20000 });
    record(`${pass}: vocal harmoniser re-renders from the IndexedDB recording after reload`, (await page.getByTestId("vocal-no-recording").count()) === 0);
    await page.getByTestId("arrangement-panel").first().getByRole("radio", { name: /Guitar/ }).click();
    await chords.getByTestId("source-badge").waitFor({ timeout: 30000 }); // ?run=chords regenerated them after the reload

    // 9–10: Continue My Melody
    await page.getByTestId("continue-melody").click();
    const contNotes = page.getByTestId("continuation-notes");
    await contNotes.waitFor({ timeout: 30000 });
    const cont = await contNotes.locator("span > span:first-child").allTextContents();
    record(`${pass}: melody continuation (4–8 notes)`, cont.length >= 4 && cont.length <= 8, cont.join(" "));
    if (pass === "mock") record("mock: out-of-key suggestion moved into the key and disclosed", await page.getByText(/F#4 → F4/).isVisible());

    // interpretation
    await page.getByTestId("interpret-melody").click();
    await page.locator("#interpret").getByText(/Where to take it next/).waitFor({ timeout: 30000 });
    record(`${pass}: musical interpretation`, true);

    // theory tutor
    await page.locator("#tutor").getByRole("button", { name: /Why is this melody likely in C major\?/ }).click();
    await page.locator("#tutor article").waitFor({ timeout: 30000 });
    const answer = await page.locator("#tutor article").textContent();
    record(`${pass}: theory tutor answers using the melody`, pass === "mock" ? /MOCK paragraph/.test(answer ?? "") : /C major/.test(answer ?? ""), (answer ?? "").slice(0, 70));

    // 11–12: practice coach → metronome
    await page.getByTestId("create-plan").click();
    const startMetro = page.getByRole("button", { name: /Start metronome at \d+/ });
    await startMetro.waitFor({ timeout: 30000 });
    const bpm = (await startMetro.textContent())?.match(/\d+/)?.[0];
    await startMetro.click();
    const navChip = page.locator("header").getByRole("button", { name: `${bpm} BPM` });
    await navChip.waitFor({ timeout: 5000 });
    record(`${pass}: practice plan starts the metronome at its BPM`, (await navChip.textContent())?.includes(`${bpm} BPM`) ?? false, `${bpm} BPM`);
    await page.screenshot({ path: join(OUT, `03-studio-${pass}.png`), fullPage: true });
    await navChip.click();
    if (pass === "offline") {
      await axeScan(page, "dark studio");
      record("theme: light applies live across the populated Studio", (await setTheme(page, "Light theme")) === "light");
      await axeScan(page, "light studio");
      await page.screenshot({ path: join(OUT, "03-studio-light.png"), fullPage: true });
      await setTheme(page, "Dark theme");
    }

    // 13: tools page reachable, metronome works
    await page.getByRole("link", { name: "Music Tools" }).first().click();
    await page.waitForURL(/\/tools/);
    await page.getByRole("button", { name: /^Start$/ }).click();
    let sawBeat = false;
    for (let i = 0; i < 20 && !sawBeat; i++) {
      sawBeat = (await page.locator("span.scale-125").count()) > 0;
      await page.waitForTimeout(100);
    }
    record(`${pass}: metronome beat indicator animates`, sawBeat);
    await page.getByRole("button", { name: /^Stop$/ }).click();

    if (pass === "offline") {
      // ---- theme system ----
      const html = await (await fetch(BASE + "/")).text();
      const at = html.indexOf("keymuse.theme");
      record("theme: no-flash script is inline in <head>, before the body", at > 0 && at < html.indexOf("</head>") && at < html.indexOf("<body"));
      for (const [label, value] of [
        ["Light theme", "light"],
        ["Dark theme", "dark"],
      ] as const) {
        await page.goto(BASE + "/tools");
        const applied = await setTheme(page, label);
        const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        record(`theme: ${value} applies`, applied === value, `body ${bg}`);
        await page.reload({ waitUntil: "domcontentloaded" });
        const kept = await page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem("keymuse.theme")]);
        record(`theme: ${value} persists and is applied by DOMContentLoaded (no flash)`, kept[0] === value && kept[1] === value, kept.join(" / "));
        for (const path of ["/", "/analyze", "/studio", "/tools"]) {
          await page.goto(BASE + path);
          await page.waitForTimeout(500);
          await axeScan(page, `${value} ${path}`);
          if (value === "light") await page.screenshot({ path: join(OUT, `L-${path === "/" ? "home" : path.slice(1)}.png`), fullPage: true });
        }
      }
      await page.emulateMedia({ colorScheme: "light" });
      const sysLight = await setTheme(page, "Use system theme");
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForTimeout(200);
      const sysDark = await page.evaluate(() => document.documentElement.dataset.theme);
      record("theme: System follows the OS preference live", sysLight === "light" && sysDark === "dark", `${sysLight} → ${sysDark}`);
      await setTheme(page, "Dark theme");

      await page.setViewportSize({ width: 390, height: 844 });
      for (const [path, file] of [
        ["/", "m1-home"],
        ["/analyze", "m2-analyzer"],
        ["/studio", "m3-studio"],
        ["/tools", "m4-tools"],
      ]) {
        await page.goto(BASE + path);
        await page.waitForTimeout(700);
        const [sw, vw] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        record(`mobile ${path}: no horizontal overflow at 390 px`, sw <= vw, `document ${sw}px vs viewport ${vw}px`);
        await page.screenshot({ path: join(OUT, `${file}.png`), fullPage: true });
      }
      await setTheme(page, "Light theme");
      for (const [path, file] of [
        ["/analyze", "m2-analyzer-light"],
        ["/studio", "m3-studio-light"],
      ]) {
        await page.goto(BASE + path);
        await page.waitForTimeout(700);
        const [sw2, vw2] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
        record(`mobile light ${path}: no horizontal overflow`, sw2 <= vw2, `${sw2}px vs ${vw2}px`);
        await page.screenshot({ path: join(OUT, `${file}.png`), fullPage: true });
      }
      await setTheme(page, "Dark theme");
    }
    checkErrors();
  } catch (e) {
    record(`${pass}: flow aborted`, false, (e as Error).message.split("\n")[0]);
    await page.screenshot({ path: join(OUT, `error-${pass}.png`), fullPage: true }).catch(() => {});
  } finally {
    await browser.close();
  }
}

async function tunerFlow(guitarWav: string) {
  const browser = await launch(guitarWav);
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  try {
    await page.goto(`${BASE}/tools`);
    await page.getByRole("button", { name: "Start tuner" }).click();
    await page.waitForTimeout(1500);
    const meter = (await page.getByRole("img", { name: /Tuning meter/ }).getAttribute("aria-label")) ?? "";
    const body = (await page.locator("#tuner").textContent()) ?? "";
    const hz = body.match(/(\d+\.\d) Hz/)?.[1];
    record("tuner: reads the A string (110 Hz) from the microphone stream", !!hz && Math.abs(Number(hz) - 110) < 1, `${hz} Hz · ${meter}`);
    record("tuner: shows in tune for a 110 Hz pluck", /In tune/.test(meter), meter);
    await page.screenshot({ path: join(OUT, "04-tuner.png") });
    await page.getByRole("button", { name: "Stop tuner" }).click();
  } catch (e) {
    record("tuner: flow aborted", false, (e as Error).message.split("\n")[0]);
  } finally {
    await browser.close();
  }
}

async function deniedFlow() {
  // no fake-UI flag and no permission granted → the browser denies the mic; the app must explain it
  const browser = await chromium.launch({ executablePath: findBrowser(), headless: true, args: ["--use-fake-device-for-media-stream", "--deny-permission-prompts"] });
  const page = await browser.newPage();
  try {
    await page.goto(`${BASE}/analyze`);
    await page.getByRole("button", { name: "Start recording" }).click();
    const alert = page.getByRole("alert").filter({ hasText: /microphone/i }); // Next.js also renders a route-announcer alert
    await alert.waitFor({ timeout: 8000 });
    record("microphone denied → clear error message", /permission was denied/i.test((await alert.textContent()) ?? ""), (await alert.textContent()) ?? "");
  } catch (e) {
    record("microphone denied → clear error message", false, (e as Error).message.split("\n")[0]);
  } finally {
    await browser.close();
  }
}

async function main() {
  const humWav = join(OUT, "hum-twinkle.wav");
  const guitarWav = join(OUT, "guitar-A2.wav");
  const h = hum(TWINKLE.map((note) => ({ note, dur: 0.4, dipAfter: 0.06 })), { lead: 0.8, tail: 2.0 });
  writeWav(humWav, h.samples, h.sr);
  const pl = pluck(110, 48000, 2);
  const g = new Float32Array(pl.length * 4);
  for (let i = 0; i < 4; i++) g.set(pl, i * pl.length);
  writeWav(guitarWav, g, 48000);

  let app = await startApp({});
  try {
    const hz = await fetch(`${BASE}/healthz`);
    const hzBody = await hz.json();
    record("offline: /healthz returns HTTP 200 ok", hz.status === 200 && hzBody.status === "ok", `${hz.status} ${JSON.stringify(hzBody)}`);
    const status = await (await fetch(`${BASE}/api/gemini`)).json();
    record("offline: /api/gemini reports not configured (no key, no model)", status.status === "not_configured", status.message);
    await primaryFlow("offline", humWav);
    await tunerFlow(guitarWav);
    await deniedFlow();
  } finally {
    app.kill();
  }

  const mock = await startMockGemini();
  app = await startApp({ GEMINI_API_KEY: "e2e-fake-key", GEMINI_MODEL: "gemini-4-hydrogen", GEMINI_API_BASE_URL: `http://127.0.0.1:${MOCK_PORT}` });
  try {
    const status = await (await fetch(`${BASE}/api/gemini`)).json();
    record("mock: /api/gemini verifies the model via models.get", status.status === "ok", `${status.displayName}`);
    await primaryFlow("mock", humWav);
  } finally {
    app.kill();
    mock.close();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} e2e checks passed. Screenshots: ${OUT}`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
