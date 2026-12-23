/**
 * The SR-18's top panel as the page draws it: every control where it sits on the unit, with the label printed on
 * it. Measured from the "top panel physical layout" drawing in the SR-18 reference manual: positions on a 0-100 grid
 * across the panel's body (which is about 1.32 times as wide as it is tall), each to about ±1 unit.
 *
 * - The keys are drawn a little larger than on the unit (each around its own centre, so the gaps keep their order):
 *   at the unit's own size most labels would not fit.
 * - Codes are the firmware's key numbers (KEYS in src/write/stub.ts): all 48 are on the panel, one control each.
 * - The PAGE pair: the upper key (△ PAGE) is taken as code 26 (PAGE_RIGHT, "next") and the lower (▽ PAGE) as 34,
 *   from the manual's "page up / page right" wording and the firmware's names. Inferred, not tried on a unit.
 * - Not keys: the VALUE / TEMPO dial (an encoder: here each step of it is one press of INC or DEC, `DIAL_KEYS`), the
 *   REC and TEMPO lights, the screen. The volume knob and the power switch are on the back.
 * - What may be sent is here too: `refused` keys are drawn and never sent (down or up), and only `LATCHABLE` keys can
 *   be held down from the page. This file is the panel's whole description: the drawing (PanelFace.tsx) and the key
 *   sending (panelKeys.ts) read it, and neither adds to it.
 */
import { KEYS } from "../write/stub";

/** The panel's aspect ratio: one grid unit across is this many times one grid unit down. */
export const PANEL_ASPECT = 1.32;

/** A box on the grid: [left, top, right, bottom]. */
export type Box = readonly [number, number, number, number];

export interface PanelKey {
  code: number;
  /** As printed on the key ("PATTERN/SONG"); a line break is "\n". */
  label: string;
  /** Printed smaller under the label ("(ENTER)"). */
  sub?: string;
  /** What a screen reader says and the key log shows ("PLAY"). */
  name: string;
  /** Centre and size on the grid. */
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** A triangle printed with the label. */
  arrow?: "up" | "down";
  /** Drawn but never sent (RECORD SETUP). */
  refused?: string;
  /** A note for the tooltip (the PAGE mapping is inferred). */
  hint?: string;
}

export interface PanelPad {
  pad: number;
  code: number;
  /** The drum name printed on the pad. */
  name: string;
  /** The note letter printed in its top right corner. */
  note: string;
  /** Pads 4-6: the small cymbal picture printed after "HiHat" (closed, a little apart, wide apart). */
  hat?: "closed" | "near" | "wide";
}

export interface PanelGroup {
  id: string;
  /** For screen readers (role=group). */
  name: string;
  box: Box;
  /** At narrow widths the group is drawn on its own, this many times taller than its true shape (so keys are tall enough to tap). */
  stretch: number;
}

const key = (name: keyof typeof KEYS, label: string, cx: number, cy: number, w: number, h: number, more: Partial<PanelKey> = {}): PanelKey => ({
  code: KEYS[name] as number,
  label,
  name: label.replace("/\n", "/").replace("\n", " "),
  cx,
  cy,
  w,
  h,
  ...more,
});

/** The whole drawing's frame on the grid (the body of the panel, a little trimmed). */
export const FRAME: Box = [6, 4, 94, 97];

export const GROUPS: PanelGroup[] = [
  { id: "top", name: "Screen and dial", box: [6, 4, 94, 38], stretch: 1 },
  { id: "left", name: "Number, pad bank and transport keys", box: [6, 39.5, 58.2, 65.5], stretch: 1.6 },
  { id: "right", name: "Mode and setup keys", box: [58.2, 39.5, 94, 65.5], stretch: 1.25 },
  { id: "pads", name: "Pads", box: [6, 68, 94, 97], stretch: 2.1 },
];

/** Number keys: 1-5 on the top row, 6-9 and 0 under them. */
const NUM_X = [12.0, 20.5, 29.0, 37.4, 45.9];
const NW = 6.6;
const NH = 4.2;

export const KEYS_ON_PANEL: PanelKey[] = [
  ...[1, 2, 3, 4, 5].map((n, i) => key(`NUM${n}` as keyof typeof KEYS, String(n), NUM_X[i]!, 43.0, NW, NH, { name: `Number ${n}` })),
  ...[6, 7, 8, 9, 0].map((n, i) => key(`NUM${n}` as keyof typeof KEYS, String(n), NUM_X[i]!, 48.1, NW, NH, { name: `Number ${n}` })),
  key("DRUM", "DRUM", 12.0, 53.6, NW, NH),
  key("PERC", "PERC", 20.5, 53.6, NW, NH),
  key("BASS", "BASS", 29.0, 53.6, NW, NH),
  key("PATPLAY", "PTN\nPLAY", 37.7, 53.6, NW, NH),
  key("ROLL", "ROLL", 45.9, 53.6, NW, NH),
  key("INC", "INC", 54.0, 45.0, 4.4, 6.8, { arrow: "up" }),
  key("DEC", "DEC", 54.0, 52.1, 4.4, 6.8, { arrow: "down" }),
  key("REC", "REC", 12.0, 60.9, 5.8, 5.6, { sub: "(ENTER)" }),
  key("PLAY", "PLAY", 19.3, 60.9, 6.7, 5.6, { sub: "(PAUSE)" }),
  key("STOP", "STOP", 27.7, 60.9, 6.9, 5.6),
  key("A", "A", 35.1, 60.9, 5.2, 5.6),
  key("B", "B", 41.0, 60.9, 5.2, 5.6),
  key("FILL", "FILL", 47.0, 60.9, 5.2, 5.6),
  key("MUTE", "MUTE", 53.1, 60.9, 5.2, 5.6),
  key("SONG", "PATTERN/\nSONG", 62.6, 43.2, 6.3, 4.6),
  key("PRESET", "PRESET/\nUSER", 69.4, 43.2, 6.3, 4.6),
  key("STEPEDIT", "STEP\nEDIT", 76.3, 43.2, 6.3, 4.6),
  key("DRUMSET", "DRUM\nSET", 62.6, 48.7, 6.3, 4.6),
  key("RECSET", "RECORD\nSETUP", 69.4, 48.7, 6.3, 4.6, { refused: "never sent: it froze the unit twice" }),
  key("SYSSET", "SYSTEM\nSETUP", 76.3, 48.7, 6.3, 4.6),
  key("SAVE", "SAVE/\nCOPY", 62.6, 54.2, 6.3, 4.6),
  key("ERASE", "ERASE", 69.4, 54.2, 6.3, 4.6),
  key("EFFECTS", "EFFECTS", 76.3, 54.2, 6.3, 4.6),
  key("PAGE_RIGHT", "PAGE", 87.0, 43.0, 6.6, 4.2, { arrow: "up", name: "PAGE up", hint: "which PAGE key is which is inferred" }),
  key("PAGE_LEFT", "PAGE", 87.0, 49.1, 6.6, 4.2, { arrow: "down", name: "PAGE down", hint: "which PAGE key is which is inferred" }),
  key("TAP", "TAP\nTEMPO", 87.0, 59.4, 7.4, 8.4),
];

/** Pads 1-12 as printed: the bottom row is 1-6, the top row 7-12. */
export const PADS: PanelPad[] = [
  { pad: 1, code: KEYS.PAD1!, name: "Kick", note: "F" },
  { pad: 2, code: KEYS.PAD2!, name: "Snare 1", note: "G" },
  { pad: 3, code: KEYS.PAD3!, name: "Snare 2", note: "A" },
  { pad: 4, code: KEYS.PAD4!, name: "HiHat", note: "B", hat: "closed" },
  { pad: 5, code: KEYS.PAD5!, name: "HiHat", note: "C", hat: "near" },
  { pad: 6, code: KEYS.PAD6!, name: "HiHat", note: "D", hat: "wide" },
  { pad: 7, code: KEYS.PAD7!, name: "Tom 1", note: "E" },
  { pad: 8, code: KEYS.PAD8!, name: "Tom 2", note: "F#" },
  { pad: 9, code: KEYS.PAD9!, name: "Tom 3", note: "G#" },
  { pad: 10, code: KEYS.PAD10!, name: "Crash", note: "A#" },
  { pad: 11, code: KEYS.PAD11!, name: "Ride", note: "C#" },
  { pad: 12, code: KEYS.PAD12!, name: "Bell", note: "D#" },
];

/** Pad n's printed name, with the hi-hat picture in words for pads 4-6 ("HiHat (closed)"). */
export function padName(pad: number): string {
  const p = PADS[pad - 1];
  if (!p) return `Pad ${pad}`;
  return p.hat ? `${p.name} (${HAT_WORDS[p.hat]})` : p.name;
}

/** What the cymbal picture on pads 4-6 shows. Which hi-hat sound each one means is not stated in the manual. */
export const HAT_WORDS = { closed: "closed", near: "half open", wide: "open" } as const;

/** Pad columns' centres; the top row (pads 7-12) and the bottom row (1-6). */
export const PAD_X = [15.1, 29.1, 43.1, 57.1, 71.0, 85.0];
export const PAD_TOP_Y = 76.2;
export const PAD_BOTTOM_Y = 88.3;
export const PAD_W = 12.2;
export const PAD_H = 10.4;

/** The screen, the dial and the two lights. */
export const LCD_BOX: Box = [33.4, 7.5, 66.6, 34.3];
export const DIAL = { cx: 80.1, cy: 20.0, d: 21.7 };
export const LEDS = [
  { id: "rec", label: "REC", cx: 11.7, cy: 31.7 },
  { id: "tempo", label: "TEMPO", cx: 23.4, cy: 31.7 },
];
/** The boxes printed around the number keys and around DRUM / PERC / BASS. */
export const PRINTED_BOXES: Box[] = [
  [8.2, 40.4, 50.0, 50.8],
  [8.2, 51.1, 32.8, 56.1],
];

/** A box on the grid as CSS percentages of the group it sits in. */
export function within(group: Box, b: Box): { left: string; top: string; width: string; height: string } {
  const gw = group[2] - group[0];
  const gh = group[3] - group[1];
  const pct = (n: number) => `${+n.toFixed(3)}%`;
  return {
    left: pct(((b[0] - group[0]) / gw) * 100),
    top: pct(((b[1] - group[1]) / gh) * 100),
    width: pct(((b[2] - b[0]) / gw) * 100),
    height: pct(((b[3] - b[1]) / gh) * 100),
  };
}

/** The box a key or pad is drawn in, from its centre and size. */
export function boxOf(cx: number, cy: number, w: number, h: number): Box {
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
}

/** A group's own shape (width over height), from the grid's units and the panel's aspect. */
export function aspectOf(b: Box, stretch = 1): number {
  return ((b[2] - b[0]) * PANEL_ASPECT) / ((b[3] - b[1]) * stretch);
}

/** Which group a point of the grid is in. */
export function groupAt(x: number, y: number): PanelGroup {
  return GROUPS.find((g) => x >= g.box[0] && x <= g.box[2] && y >= g.box[1] && y <= g.box[3]) ?? (GROUPS[0] as PanelGroup);
}

/**
 * Keys that may be held down from the page (latched: their idle bit stays cleared until let go, so the unit sees a
 * real held key). A key held this way is a modifier: MUTE + DRUM / PERC / BASS toggles that layer's mute, TAP +
 * the dial edits the tempo, ROLL + pads note-repeats, ERASE + pads erases, REC + PLAY records, SONG + PLAY plays the
 * song, FILL held keeps the fill (read from the firmware). Only MUTE has been held on a unit (`LATCH_TESTED`).
 */
export const LATCHABLE: ReadonlySet<number> = new Set(
  ["MUTE", "TAP", "ROLL", "ERASE", "REC", "SONG", "FILL"].map((k) => KEYS[k] as number),
);
/** Held from the page on a unit: MUTE (23 Dec 2026, with DRUM: the drum mute toggled). */
export const LATCH_TESTED: ReadonlySet<number> = new Set([KEYS.MUTE as number]);
/** What the page says when a key that can't be held was pressed with the latch. */
export const LATCH_ONLY_NOTE = "Only MUTE, TAP, ROLL, ERASE, REC, SONG and FILL can be held from the page.";
/** What holding is for, for the hold bar. */
export const LATCH_HINT =
  "A held key is a modifier: hold MUTE, then press DRUM, PERC or BASS to mute that layer; hold TAP and turn the dial to change the tempo.";
/** The untested part of holding keys, for its label. */
export const LATCH_UNTESTED = "held keys other than MUTE: untested on a unit";

/** The VALUE / TEMPO dial's steps: each one press of INC (a step clockwise) or DEC (anticlockwise). */
export const DIAL_KEYS = { inc: KEYS.INC as number, dec: KEYS.DEC as number } as const;
/** Degrees of drag round the dial for one step. */
export const DIAL_STEP_DEG = 30;
/** Wheel or trackpad travel (pixels) for one step. */
export const DIAL_STEP_PX = 60;
/** Steps waiting to be sent, at most (more are dropped, so a fast spin never piles up). */
export const DIAL_MAX_PENDING = 12;

/** Every code drawn as refused (never sent, down or up). */
export const REFUSED_ON_PANEL: ReadonlySet<number> = new Set(KEYS_ON_PANEL.filter((k) => k.refused).map((k) => k.code));

/** A key's printed name by code ("MUTE", "Pad 1 Kick"). */
export function keyName(code: number): string {
  const k = KEYS_ON_PANEL.find((x) => x.code === code);
  if (k) return k.name;
  const p = PADS.find((x) => x.code === code);
  return p ? `Pad ${p.pad} ${p.name}` : `key ${code}`;
}
