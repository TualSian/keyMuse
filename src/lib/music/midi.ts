// Minimal Standard MIDI File (type 1) writer — no dependencies. Exports the melody, harmony voices
// and chords so users can continue in GarageBand, Logic, FL Studio, MuseScore, etc.

export interface MidiNote {
  midi: number;
  start: number; // seconds
  duration: number; // seconds
  velocity?: number;
}

export interface MidiTrack {
  name: string;
  program: number; // General MIDI program (0-based)
  notes: MidiNote[];
}

export const PPQ = 480;

/** MIDI variable-length quantity. */
export function vlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes = [v & 0x7f];
  while ((v >>= 7) > 0) bytes.unshift((v & 0x7f) | 0x80);
  return bytes;
}

const str = (s: string) => [...s].map((c) => c.charCodeAt(0) & 0x7f);
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number) => [(n >>> 8) & 255, n & 255];

function chunk(type: string, data: number[]): number[] {
  return [...str(type), ...u32(data.length), ...data];
}

function metaText(type: number, text: string): number[] {
  const bytes = str(text.slice(0, 120));
  return [0xff, type, ...vlq(bytes.length), ...bytes];
}

/** Build a type-1 MIDI file: track 0 = tempo map, then one track per MidiTrack (channel = index). */
export function buildMidi(tracks: MidiTrack[], bpm: number): Uint8Array {
  const tempo = Math.round(60_000_000 / Math.max(20, Math.min(300, bpm)));
  const ticks = (sec: number) => Math.round((sec * bpm * PPQ) / 60);
  const conductor = [
    0, ...metaText(0x03, "KeyMuse"),
    0, 0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 0x04, 4, 2, 24, 8, // 4/4
    0, 0xff, 0x2f, 0x00,
  ];
  const out = [...chunk("MThd", [...u16(1), ...u16(tracks.length + 1), ...u16(PPQ)]), ...chunk("MTrk", conductor)];
  tracks.forEach((t, i) => {
    const ch = i % 16 === 9 ? (i + 1) % 16 : i % 16; // skip the GM drum channel
    const events: { tick: number; order: number; bytes: number[] }[] = [];
    for (const n of t.notes) {
      const on = ticks(n.start);
      const off = Math.max(on + 1, ticks(n.start + n.duration));
      const key = Math.max(0, Math.min(127, Math.round(n.midi)));
      events.push({ tick: on, order: 1, bytes: [0x90 | ch, key, Math.max(1, Math.min(127, n.velocity ?? 90))] });
      events.push({ tick: off, order: 0, bytes: [0x80 | ch, key, 0] }); // note-offs first at equal ticks
    }
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const data: number[] = [0, ...metaText(0x03, t.name), 0, 0xc0 | ch, t.program & 127];
    let last = 0;
    for (const e of events) {
      data.push(...vlq(e.tick - last), ...e.bytes);
      last = e.tick;
    }
    data.push(0, 0xff, 0x2f, 0x00);
    out.push(...chunk("MTrk", data));
  });
  return new Uint8Array(out);
}
