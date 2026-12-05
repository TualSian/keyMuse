// Stress check for the browser capture path: record the same fake-microphone WAV N times in a row
// and report how often the transcription is exact. Failing captures are saved for inspection.
// Usage: npm run build && npx tsx tests/e2e/capture-repeat.e2e.ts [N]

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { hum } from "../helpers/synth";

const ROOT = resolve(__dirname, "../..");
const OUT = join(ROOT, "test-results", "e2e");
mkdirSync(OUT, { recursive: true });
const PORT = 3221;
const N = Number(process.argv[2] ?? 12);
const WANT = "C4 C4 G4 G4 A4 A4 G4";

function wav(path: string, s: Float32Array, sr: number) {
  const b = Buffer.alloc(44 + s.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + s.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(s.length * 2, 40);
  s.forEach((v, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2));
  writeFileSync(path, b);
}

async function main() {
  const src = join(OUT, "repeat-source.wav");
  const h = hum(WANT.split(" ").map((note) => ({ note, dur: 0.4, dipAfter: 0.06 })), { lead: 0.8, tail: 2.0 });
  wav(src, h.samples, h.sr);
  const app = spawn(process.execPath, [join(ROOT, "node_modules/next/dist/bin/next"), "start", "-p", String(PORT), "-H", "127.0.0.1"], { cwd: ROOT, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}`)).ok) break;
    } catch {
      /* wait */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const exe = [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => p && existsSync(p))!;
  let exact = 0;
  try {
    for (let i = 1; i <= N; i++) {
      const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${src}%noloop`] });
      const page = await browser.newPage();
      await page.addInitScript(() => ((window as unknown as { __KEYMUSE_CAPTURE__: unknown }).__KEYMUSE_CAPTURE__ = true));
      await page.goto(`http://127.0.0.1:${PORT}/analyze`);
      await page.getByRole("button", { name: "Start recording" }).click();
      await page.getByTestId("recorder-status").filter({ hasText: /Recording/ }).waitFor({ timeout: 8000 });
      await page.waitForTimeout(5000);
      await page.getByRole("button", { name: "Stop recording" }).click();
      await page.getByTestId("key-card").waitFor({ timeout: 15000 });
      const got = (await page.getByRole("list", { name: "Detected notes" }).locator("li > span:first-child").allTextContents()).join(" ");
      const ok = got === WANT;
      if (ok) exact++;
      else {
        const cap = (await page.evaluate(() => (window as unknown as { __KEYMUSE_CAPTURE__: unknown }).__KEYMUSE_CAPTURE__)) as { samples: number[]; sampleRate: number };
        wav(join(OUT, `repeat-fail-${i}.wav`), Float32Array.from(cap.samples), cap.sampleRate);
      }
      console.log(`${ok ? "OK " : "BAD"} run ${i}: ${got}`);
      await browser.close();
    }
  } finally {
    app.kill();
  }
  console.log(`\n${exact}/${N} captures transcribed exactly`);
  process.exit(exact === N ? 0 : 1);
}
main();
