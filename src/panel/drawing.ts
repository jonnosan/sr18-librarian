/**
 * The top panel as data for the kit's drawing, made from its description (layout.ts): once at the unit's own proportions, and once for a phone, where
 * the four blocks stand under one another, each as wide as the screen, so that every key can be hit with a finger. What the kit doesn't draw (the
 * screen's glass, the two lights' flashing, the cymbals and numbers on the pads) is laid over it (views/Front.tsx), at the places given here.
 */
import type { Key, PanelData } from "jtx-panel-kit/view/types";
import { DIAL, DIAL_KEYS, DIAL_MAX_PENDING, DIAL_STEP_DEG, DIAL_STEP_PX, FRAME, GROUPS, KEYS_ON_PANEL, LATCHABLE, LCD_BOX, LEDS, PADS, PAD_BOTTOM_Y, PAD_H, PAD_TOP_Y, PAD_W, PAD_X, PRINTED_BOXES, type Box, type PanelKey, padName } from "./layout";
import { KEYS } from "../write/stub";
import { TESTED_KEYS } from "../claims";

export interface Rect { x: number; y: number; w: number; h: number }
export interface Drawing {
  data: PanelData;
  w: number;
  h: number;
  glass: Rect;
  lights: { id: string; label: string; x: number; y: number; r: number }[];
  dial: { x: number; y: number; r: number };
  pads: (Rect & { pad: number; hat?: "closed" | "near" | "wide" })[];
}
/** a block of the grid put somewhere, `sx` and `sy` of the drawing's units to one of the grid's */
interface Placed { box: Box; x: number; y: number; sx: number; sy: number }
const boxOf = (id: string): Box => (GROUPS.find((g) => g.id === id) as (typeof GROUPS)[number]).box;
const at = (p: Placed, cx: number, cy: number) => ({ x: p.x + (cx - p.box[0]) * p.sx, y: p.y + (cy - p.box[1]) * p.sy });
const inside = (p: Placed, k: { cx: number; cy: number }) => k.cx >= p.box[0] && k.cx <= p.box[2] && k.cy >= p.box[1] && k.cy <= p.box[3];

/** The largest print that fits its key: at most `most`, and the small line under it must fit too. */
function printSize(k: PanelKey, w: number, h: number, most: number): number {
  const lines = k.label.split("\n"), longest = Math.max(...lines.map((l) => l.length)), room = k.arrow ? 0.3 : lines.length > 1 ? 0.37 : k.sub ? 0.36 : 0.42;
  return Math.min(h * room, (w * 1.18) / longest, k.sub ? (w * 1.18) / (k.sub.length * 0.62) : most, most);
}
function draw(blocks: Record<"top" | "left" | "right" | "pads", Placed>, size: { w: number; h: number; most: number; corner: number }, place: Pick<Drawing, "glass" | "lights" | "dial"> & { dialText: PanelData["texts"][number] }): Drawing {
  const keys = (p: Placed): Key[] => KEYS_ON_PANEL.filter((k) => inside(p, k)).map((k) => {
    const w = k.w * p.sx, h = k.h * p.sy;
    return { kind: "key", id: `key-${k.code}`, code: k.code, label: k.label, name: k.name, labelSize: printSize(k, w, h, size.most), ...at(p, k.cx, k.cy), w, h, ...(k.sub ? { sub: k.sub } : {}), ...(k.arrow ? { arrow: k.arrow } : {}), ...(k.hint ? { hint: k.hint } : {}), ...(k.refused || TESTED_KEYS.has(k.code) ? {} : { untested: true }) };
  });
  const pads = PADS.map((p) => ({ p, ...at(blocks.pads, PAD_X[(p.pad - 1) % 6] as number, p.pad > 6 ? PAD_TOP_Y : PAD_BOTTOM_Y), w: PAD_W * blocks.pads.sx, h: PAD_H * blocks.pads.sy }));
  const outline = (p: Placed, b: Box) => { const a = at(p, b[0], b[1]), z = at(p, b[2], b[3]); return { ...a, w: z.x - a.x, h: z.y - a.y, r: 6, look: "outline" as const }; };
  return {
    w: size.w, h: size.h, glass: place.glass, lights: place.lights, dial: place.dial,
    pads: pads.map(({ p, x, y, w, h }) => ({ pad: p.pad, x: x - w / 2, y: y - h / 2, w, h, ...(p.hat ? { hat: p.hat } : {}) })),
    data: {
      device: "SR-18", view: [0, 0, size.w, size.h],
      shapes: [{ x: 1, y: 1, w: size.w - 2, h: size.h - 2, r: 16, look: "body" }, { ...place.glass, r: 8, look: "well" }, ...PRINTED_BOXES.map((b) => outline(blocks.left, b)), outline(blocks.pads, [8, 69.6, 92, 95])],
      texts: [...place.lights.map((l) => ({ x: l.x, y: l.y + l.r + size.most * 0.95, text: l.label, size: size.most * 0.75 })), place.dialText],
      controls: [
        { kind: "wheel", id: "dial", label: "VALUE / TEMPO dial", ...place.dial, stepDeg: DIAL_STEP_DEG, stepPx: DIAL_STEP_PX },
        ...keys(blocks.left), ...keys(blocks.right),
        ...pads.map(({ p, x, y, w, h }): Key => ({ kind: "key", look: "pad", id: `key-${p.code}`, code: p.code, label: p.name, name: `Pad ${p.pad}, ${padName(p.pad)}`, corner: p.note, cornerSize: size.corner, labelSize: Math.min(size.most, (w * 1.5) / 7), x, y, w, h, ...(TESTED_KEYS.has(p.code) ? {} : { untested: true }) })),
      ],
      rules: { refused: Object.fromEntries(KEYS_ON_PANEL.flatMap((k) => (k.refused ? [[String(k.code), k.refused]] : []))), latchable: [...LATCHABLE], wheel: { ...DIAL_KEYS, most: DIAL_MAX_PENDING }, stop: KEYS.STOP as number },
    },
  };
}

// at the unit's own proportions: 1.32 times as wide as the grid is
const SX = 13.2, SY = 10, whole = (id: string): Placed => { const b = boxOf(id); return { box: b, x: (b[0] - FRAME[0]) * SX, y: (b[1] - FRAME[1]) * SY, sx: SX, sy: SY }; };
const top = whole("top"), middle = at(top, DIAL.cx, DIAL.cy), a = at(top, LCD_BOX[0], LCD_BOX[1]), z = at(top, LCD_BOX[2], LCD_BOX[3]);
export const WIDE: Drawing = draw({ top, left: whole("left"), right: whole("right"), pads: whole("pads") }, { w: (FRAME[2] - FRAME[0]) * SX, h: (FRAME[3] - FRAME[1]) * SY, most: 21, corner: 17 }, {
  glass: { ...a, w: z.x - a.x, h: z.y - a.y },
  lights: LEDS.map((l) => ({ id: l.id, label: l.label, r: 9, ...at(top, l.cx, l.cy) })),
  dial: { ...middle, r: (DIAL.d / 2) * SX },
  dialText: { x: middle.x, y: middle.y + (DIAL.d / 2) * SX + 24, text: "VALUE / TEMPO", size: 16 },
});

// for a phone: one of these units is about a pixel there
const W = 360, wide = (id: string, y: number, sy: number): Placed => { const b = boxOf(id); return { box: b, x: 6, y, sx: (W - 12) / (b[2] - b[0]), sy }; };
export const NARROW: Drawing = draw({ top, left: wide("left", 296, 10.4), right: wide("right", 572, 9.6), pads: wide("pads", 826, 8) }, { w: W, h: 1064, most: 15, corner: 11 }, {
  glass: { x: 8, y: 8, w: W - 16, h: 184 },
  lights: LEDS.map((l, i) => ({ id: l.id, label: l.label, r: 6, x: 34 + i * 58, y: 228 })),
  dial: { x: 304, y: 244, r: 44 },
  dialText: { x: 248, y: 249, text: "VALUE / TEMPO", size: 11, anchor: "end" },
});
