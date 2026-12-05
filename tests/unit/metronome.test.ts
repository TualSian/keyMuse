// Metronome scheduling tests with a fake audio clock and a manual (jittery) ticker.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Metronome, type MetronomeClock, type Ticker } from "../../src/lib/audio/metronome";

function fakeClock() {
  const node = () => ({ connect: (n: unknown) => n, start() {}, stop() {}, type: "", frequency: { value: 0 }, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } });
  const clock = { currentTime: 0, destination: {}, createOscillator: node, createGain: node, createBiquadFilter: node };
  return clock as unknown as MetronomeClock & { currentTime: number };
}
function manualTicker() {
  let cb: (() => void) | null = null;
  const t: Ticker & { tick: () => void; active: () => boolean } = { start: (c) => (cb = c), stop: () => (cb = null), tick: () => cb?.(), active: () => cb !== null };
  return t;
}
function setup(bpm: number, beats: 3 | 4 = 4) {
  const clock = fakeClock();
  const ticker = manualTicker();
  const m = new Metronome({ getClock: () => clock, ticker });
  m.bpm = bpm;
  m.beatsPerBar = beats;
  const scheduled: { beat: number; time: number; accent: boolean }[] = [];
  m.onSchedule = (beat, time, accent) => scheduled.push({ beat, time, accent });
  /** advance the clock by `seconds` in irregular steps (timer jitter of 5–60 ms) */
  const run = (seconds: number) => {
    let seed = 11;
    const end = clock.currentTime + seconds;
    while (clock.currentTime < end) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      clock.currentTime += 0.005 + (seed / 4294967296) * 0.055;
      ticker.tick();
    }
  };
  return { clock, ticker, m, scheduled, run };
}

describe("metronome scheduler", () => {
  it("schedules clicks exactly 60/BPM apart with no drift despite timer jitter", () => {
    const { m, scheduled, run } = setup(120);
    m.start();
    run(60); // one simulated minute
    assert.ok(scheduled.length >= 120);
    const first = scheduled[0].time;
    scheduled.forEach((s, i) => assert.ok(Math.abs(s.time - (first + i * 0.5)) < 1e-9, `beat ${i} at ${s.time}`));
  });
  it("accents the first beat of each bar in 4/4 and 3/4", () => {
    for (const beats of [4, 3] as const) {
      const { m, scheduled, run } = setup(100, beats);
      m.start();
      run(6);
      scheduled.forEach((s, i) => {
        assert.equal(s.beat, i % beats);
        assert.equal(s.accent, i % beats === 0);
      });
    }
  });
  it("only schedules within the lookahead window", () => {
    const { clock, m, scheduled, run } = setup(240);
    m.start();
    run(2);
    for (const s of scheduled) assert.ok(s.time <= clock.currentTime + m.scheduleAhead + 1e-9);
  });
  it("applies BPM changes from the next beat without disturbing already-scheduled clicks", () => {
    const { m, scheduled, run } = setup(60);
    m.start();
    run(3);
    const n = scheduled.length;
    m.bpm = 120;
    run(3);
    const gaps = scheduled.slice(n - 1).map((s, i, a) => (i ? s.time - a[i - 1].time : null)).filter((g): g is number => g !== null);
    assert.ok(Math.abs(gaps[0] - 1) < 1e-9 || Math.abs(gaps[0] - 0.5) < 1e-9);
    assert.ok(gaps.slice(1).every((g) => Math.abs(g - 0.5) < 1e-9));
  });
  it("clamps BPM to 40–240", () => {
    const { m } = setup(90);
    m.bpm = 10;
    assert.equal(m.bpm, 40);
    m.bpm = 999;
    assert.equal(m.bpm, 240);
  });
  it("switching 4/4 → 3/4 mid-bar restarts on a downbeat instead of skipping it", () => {
    const { m, scheduled, run } = setup(120, 4);
    m.start();
    run(1.6); // somewhere in bar 1
    m.beatsPerBar = 3;
    const n = scheduled.length;
    run(3);
    const after = scheduled.slice(n).map((s) => s.beat);
    assert.ok(after.every((b) => b < 3));
    assert.ok(after.includes(0));
  });
  it("stop() halts scheduling and the ticker; start() can resume", () => {
    const { m, ticker, scheduled, run } = setup(120);
    m.start();
    run(1);
    m.stop();
    assert.equal(ticker.active(), false);
    const n = scheduled.length;
    run(1);
    assert.equal(scheduled.length, n);
    m.start();
    run(1);
    assert.ok(scheduled.length > n);
  });
  it("skips beats missed while the tab was frozen instead of bursting them out", () => {
    const { clock, m, scheduled, run } = setup(120);
    m.start();
    run(1);
    clock.currentTime += 5; // tab frozen for 5 s
    const n = scheduled.length;
    run(0.2);
    assert.ok(scheduled.length - n <= 2, `burst of ${scheduled.length - n}`);
  });
  it("clamps click volume and supports disabling the downbeat accent + dispose()", () => {
    let disposed = false;
    const clock = fakeClock();
    const ticker = { ...manualTicker(), dispose: () => (disposed = true) };
    const m = new Metronome({ getClock: () => clock, ticker });
    m.volume = 2.5;
    assert.equal(m.volume, 1);
    m.volume = -1;
    assert.equal(m.volume, 0);
    m.accentFirst = false;
    const accents: boolean[] = [];
    m.onSchedule = (_b, _t, accent) => accents.push(accent);
    m.start();
    assert.ok(accents.length > 0 && accents.every((a) => !a));
    m.dispose();
    assert.equal(m.running, false);
    assert.equal(disposed, true);
  });
});
