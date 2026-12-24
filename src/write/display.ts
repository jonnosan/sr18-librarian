/**
 * The screen's text fields, its fixed indicators and the panel lights: port of jtx-remote `sr18_display`
 * (`read_display`, `decode`). Three peeks; vectors/display.json checks the decode and the frames byte for byte.
 *
 * Where the 1.02 app keeps them was read from the firmware off line (23 Dec 2026), **not yet read on a unit**:
 *
 * - the display model at 0x42EB30 and the copy of what is on the glass at 0x42EB60 share one layout: field 0, 8
 *   dot-matrix characters; field 1, 6; field 2, the 2-digit 7-segment number (pattern or song); field 3, the 3-digit
 *   one (the tempo when TEMPO is lit, the page number when PAGE is); the cursor; then two u32 indicator words at
 *   +0x28 / +0x2C. The glass copy has the battery and error messages put in, so it is the one shown;
 * - the blink mask over word 0 at 0x42EB94: only DRUMS, PERC and BASS flash (a muted layer's segment);
 * - the 25 light state bytes at 0x42ECE8: 0 off, 1 on, 3 a timed pulse, 5 blinking; LED 24 is the virtual REC,
 *   shown on LED 8 whenever it is not 0.
 *
 * The lit-now copies are not read: at a few reads a second they alias against the blinking, so the page runs its own
 * blink clock from the mask and the states. The TEMPO light's pulses are too short to catch: the page draws it from
 * the tempo and the run flag.
 *
 * What each indicator bit is called is inferred from where it sits and which pages set it (the setters are read from
 * the code). Bits 18 and 23 have no known glass text, nor which of 3 and 27 is DRUMSET and which EDITED.
 */
import type { StubHost } from "./stub";

export const MODEL = 0x0042eb30;
export const GLASS = 0x0042eb60;
/** Word 0 and word 1 of the model, then the glass text (32 bytes in one peek). */
export const WORDS = MODEL + 0x28;
export const BLINK = 0x0042eb94;
export const LEDS = 0x0042ece8;
export const LED_COUNT = 25;
export const READS: readonly (readonly [number, number])[] = [
  [WORDS, 32],
  [BLINK, 4],
  [LEDS, LED_COUNT],
];

/** Word 0's bits by name (inferred labels). 14 and 17 (an XR20's only) and 31 (a flag, no segment) are left out. */
export const WORD0: Readonly<Record<number, string>> = {
  0: "RECORD",
  1: "SYSTEM",
  2: "PAGE",
  3: "DRUMSET_EDITED_3", // 3 and 27 are written together and light DRUMSET EDITED (seen on a unit, 25 Dec 2026)
  4: "TEMPO",
  5: "SONG",
  6: "PRESET",
  7: "PATTERN",
  8: "USER",
  9: "QUANTIZE",
  10: "SETUP",
  11: "PERC",
  12: "DRUMS",
  13: "SWING",
  15: "DRUM_SET",
  16: "STEP_EDIT",
  18: "EQ_COMP",
  19: "BASS",
  20: "OCTAVE",
  21: "FILL_2",
  22: "USER_2",
  23: "REVERB",
  24: "PTN_PLAY",
  25: "B_2",
  26: "A_2",
  27: "DRUMSET_EDITED_27",
  28: "A",
  29: "B",
  30: "FILL",
};
export const QUANTIZE: Readonly<Record<number, string>> = {
  0x01: "1/4",
  0x11: "1/4T",
  0x09: "1/8",
  0x19: "1/8T",
  0x0d: "1/16",
  0x1d: "1/16T",
  0x0f: "1/32",
  0x1f: "1/32T",
  0x20: "OFF",
};
export const SWING: Readonly<Record<number, string>> = { 0x200: "OFF", 0x080: "54%", 0x040: "58%", 0x100: "62%" };
export const LED_NAMES: Readonly<Record<number, string>> = { 0: "TEMPO", 1: "FILL", 2: "A", 8: "REC", 10: "B", 16: "PLAY", 18: "MUTE" };
/** Pads 1..12 -> light (the app's table). */
export const PAD_LEDS = [6, 5, 4, 14, 13, 12, 22, 21, 20, 3, 11, 19] as const;
export const VIRTUAL_REC = 24;

export type Lamp = "off" | "on" | "blink";

export interface DisplayState {
  field0: string;
  field1: string;
  field2: string;
  field3: string;
  cursor: number | null;
  word0: number;
  word1: number;
  /** The blink mask, only the bits that are lit. */
  blink: number;
  /** Lit indicators by name, in bit order: on, or flashing. */
  indicators: Record<string, "on" | "blink">;
  quantize: string | null;
  swing: string | null;
  octave: "+1" | "-1" | null;
  leds: Record<string, Lamp>;
  pads: Lamp[];
}

function text(raw: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < raw.length; i++) {
    const c = (raw[i] as number) & 0x7f;
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : " ";
  }
  return s;
}

function digits(raw: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = String.fromCharCode(raw[i] as number);
    s += "0123456789-".includes(ch) ? ch : " ";
  }
  return s;
}

function mode(v: number): Lamp {
  return v & 4 ? "blink" : v & 1 ? "on" : "off";
}

const u32 = (b: ArrayLike<number>, o: number) =>
  ((b[o] as number) | ((b[o + 1] as number) << 8) | ((b[o + 2] as number) << 16) | ((b[o + 3] as number) << 24)) >>> 0;

const hex = (n: number, w: number) => "0x" + n.toString(16).padStart(w, "0");

/** The three reads (`READS`, in order) as the screen and the lights (jtx-remote `sr18_display.decode`). */
export function decodeDisplay(wordsGlass: ArrayLike<number>, blink: ArrayLike<number>, leds: ArrayLike<number>): DisplayState {
  if (wordsGlass.length !== 32 || blink.length !== 4 || leds.length !== LED_COUNT) throw new Error("decode needs 32, 4 and 25 bytes");
  const w0 = u32(wordsGlass, 0);
  const w1 = u32(wordsGlass, 4);
  const g = Array.from(wordsGlass).slice(8, 32);
  const mask = (u32(blink, 0) & w0) >>> 0;
  const st = Array.from(leds);
  if (st[VIRTUAL_REC]) st[8] = st[VIRTUAL_REC] as number;
  const indicators: Record<string, "on" | "blink"> = {};
  for (const bit of Object.keys(WORD0).map(Number).sort((a, b) => a - b)) {
    if ((w0 >>> bit) & 1) indicators[WORD0[bit] as string] = (mask >>> bit) & 1 ? "blink" : "on";
  }
  const q = w1 & 0x3f;
  const s = w1 & 0x3c0;
  const ledOut: Record<string, Lamp> = {};
  for (const i of Object.keys(LED_NAMES).map(Number).sort((a, b) => a - b)) ledOut[LED_NAMES[i] as string] = mode(st[i] as number);
  return {
    field0: text(g.slice(0, 8)),
    field1: text(g.slice(9, 15)),
    field2: digits(g.slice(16, 18)),
    field3: digits(g.slice(19, 22)),
    cursor: (g[23] as number) >= 0x80 ? null : (g[23] as number),
    word0: w0,
    word1: w1,
    blink: mask,
    indicators,
    quantize: q === 0 ? null : (QUANTIZE[q] ?? hex(q, 2)),
    swing: s === 0 ? null : (SWING[s] ?? hex(s, 3)),
    octave: w1 & 0x800 ? "+1" : w1 & 0x400 ? "-1" : null,
    leds: ledOut,
    pads: PAD_LEDS.map((i) => mode(st[i] as number)),
  };
}

/** The glass text as the page's 24-character screen line (the old screen read's shape: fields 0-3 and their gaps). */
export function glassText(wordsGlass: ArrayLike<number>): string {
  return text(Array.from(wordsGlass).slice(8, 32));
}

/** Three peeks (`READS`), decoded (jtx-remote `read_display`, `Panel.display`). */
export async function readDisplay(d: StubHost): Promise<DisplayState> {
  const [a, b, c] = await readDisplayRaw(d);
  return decodeDisplay(a, b, c);
}

/** The three reads as they came. */
export async function readDisplayRaw(d: StubHost): Promise<[Uint8Array, Uint8Array, Uint8Array]> {
  const out: Uint8Array[] = [];
  for (const [a, n] of READS) out.push(await d.peek(a, n));
  return out as [Uint8Array, Uint8Array, Uint8Array];
}

/** The tempo the screen shows (field 3 while TEMPO is lit), or null. */
export function shownTempo(s: DisplayState): number | null {
  if (!s.indicators.TEMPO) return null;
  const n = Number.parseInt(s.field3.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}
