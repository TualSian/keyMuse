// Sample-accurate metronome using the "lookahead scheduler" pattern: a coarse timer only
// *schedules* clicks slightly ahead on the AudioContext clock, so audible timing never depends
// on timer jitter. The timer runs in a Web Worker where available, because main-thread timers
// are throttled in background tabs. Dependencies are injectable so the scheduler is unit-testable.

export interface MetronomeClock {
  readonly currentTime: number;
  readonly outputLatency?: number;
  readonly baseLatency?: number;
  readonly destination: AudioNode;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  createBiquadFilter(): BiquadFilterNode;
}

export interface Ticker {
  start(cb: () => void): void;
  stop(): void;
  dispose?(): void;
}

export function createTicker(intervalMs = 25): Ticker {
  if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined" && "createObjectURL" in URL) {
    try {
      const src = `let t=null;onmessage=(e)=>{clearInterval(t);t=null;if(e.data==='start')t=setInterval(()=>postMessage(0),${intervalMs});};`;
      const url = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
      const worker = new Worker(url);
      URL.revokeObjectURL(url);
      return {
        start(cb) {
          worker.onmessage = () => cb();
          worker.postMessage("start");
        },
        stop() {
          worker.postMessage("stop");
          worker.onmessage = null;
        },
        dispose() {
          worker.postMessage("stop");
          worker.onmessage = null;
          worker.terminate();
        },
      };
    } catch {
      /* fall back to a main-thread timer */
    }
  }
  let id: ReturnType<typeof setInterval> | null = null;
  return {
    start(cb) {
      id = setInterval(cb, intervalMs);
    },
    stop() {
      if (id !== null) clearInterval(id);
      id = null;
    },
    dispose() {
      if (id !== null) clearInterval(id);
      id = null;
    },
  };
}

export interface MetronomeDeps {
  getClock: () => MetronomeClock;
  ticker?: Ticker;
  /** animation-frame scheduler for the visual beat; omit in tests */
  raf?: (cb: () => void) => number;
  caf?: (id: number) => void;
}

export class Metronome {
  private _bpm = 90;
  private _beats = 4;
  private _volume = 0.85;
  accentFirst = true;
  readonly scheduleAhead = 0.12; // seconds of audio scheduled ahead of the clock
  private nextTime = 0;
  private beat = 0;
  private active = false;
  private rafId: number | null = null;
  private queue: { beat: number; time: number }[] = [];
  private ticker: Ticker;
  /** fires on the animation frame when a beat is HEARD (latency-compensated); -1 when stopped */
  onBeat: ((beat: number) => void) | null = null;
  /** fires when a click is scheduled (used by tests and diagnostics) */
  onSchedule: ((beat: number, time: number, accent: boolean) => void) | null = null;

  constructor(private deps: MetronomeDeps) {
    this.ticker = deps.ticker ?? createTicker(25);
  }

  get running() {
    return this.active;
  }
  get bpm() {
    return this._bpm;
  }
  set bpm(v: number) {
    this._bpm = Math.max(40, Math.min(240, Math.round(v)));
  }
  get beatsPerBar() {
    return this._beats;
  }
  set beatsPerBar(n: number) {
    this._beats = n;
    if (this.beat >= n) this.beat = 0; // switching 4/4 → 3/4 mid-bar restarts at a downbeat
  }
  get volume() {
    return this._volume;
  }
  set volume(v: number) {
    this._volume = Math.max(0, Math.min(1, v));
  }

  start() {
    if (this.active) return;
    const clock = this.deps.getClock();
    this.active = true;
    this.beat = 0;
    this.nextTime = clock.currentTime + 0.06;
    this.queue = [];
    this.ticker.start(() => this.pump());
    this.pump();
    if (this.deps.raf) {
      const draw = () => {
        const c = this.deps.getClock();
        const heard = c.currentTime - (c.outputLatency || c.baseLatency || 0);
        while (this.queue.length && this.queue[0].time <= heard) this.onBeat?.(this.queue.shift()!.beat);
        if (this.active) this.rafId = this.deps.raf!(draw);
      };
      this.rafId = this.deps.raf(draw);
    }
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this.ticker.stop();
    if (this.rafId !== null) this.deps.caf?.(this.rafId);
    this.rafId = null;
    this.queue = [];
    this.onBeat?.(-1);
  }

  /** Stop and release background worker resources. */
  dispose() {
    this.stop();
    this.ticker.dispose?.();
  }

  /** Schedule every click that falls inside the lookahead window. Safe to call at any rate. */
  pump() {
    if (!this.active) return;
    const clock = this.deps.getClock();
    // if the tab was frozen for a long time, skip missed beats instead of bursting them out
    if (this.nextTime < clock.currentTime - 0.2) {
      const period = 60 / this._bpm;
      const missed = Math.ceil((clock.currentTime - this.nextTime) / period);
      this.nextTime += missed * period;
      this.beat = (this.beat + missed) % this._beats;
    }
    while (this.nextTime < clock.currentTime + this.scheduleAhead) {
      this.click(clock, this.beat, this.nextTime);
      this.queue.push({ beat: this.beat, time: this.nextTime });
      this.nextTime += 60 / this._bpm;
      this.beat = (this.beat + 1) % this._beats;
    }
  }

  private click(clock: MetronomeClock, beat: number, time: number) {
    const accent = this.accentFirst && beat === 0;
    this.onSchedule?.(beat, time, accent);
    const osc = clock.createOscillator();
    const env = clock.createGain();
    const filt = clock.createBiquadFilter();
    osc.type = "square";
    osc.frequency.value = accent ? 1760 : 1100;
    filt.type = "bandpass";
    filt.frequency.value = accent ? 2000 : 1300;
    const peak = Math.max(0.0002, (accent ? 0.55 : 0.34) * this._volume);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.exponentialRampToValueAtTime(peak, time + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    osc.connect(filt).connect(env).connect(clock.destination);
    osc.onended = () => {
      osc.disconnect();
      filt.disconnect();
      env.disconnect();
    };
    osc.start(time);
    osc.stop(time + 0.06);
  }
}
