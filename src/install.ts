/**
 * Our V2.07 on, and Alesis' stock 1.02 back, for the kit's installer: SysEx over the page's own MIDI connection to a unit
 * in Download Ready, which answers nothing. The steps, the sender, stopping, what a broken send leaves behind and the
 * other tabs are the kit's (install/installer, install/job); this says what is sent, and how fast.
 *
 * - Both images come from the owner's own copy of Alesis' update file (loader/firmware.ts: only our bytes and SHA-256
 *   sums are here), and each is sent only if its sum is one of the two; the Demo unit's made-up files can't reach a
 *   real unit, nor the other way round.
 * - From the step "find" on the unit hears nothing but the update: no ping, no reading, until its owner says that it
 *   runs again (`installer.ask()`), or was switched off after a send that broke off.
 * - A send that broke off is put right by a whole new one after a power cycle; the loader itself is never written, so
 *   its power need not be guarded, and Download Ready is always there again.
 * - V2.07's answer doesn't say that every byte landed: the loader can skip a block after misjudging an erase (seen on
 *   a unit, 25 Dec 2026). `landed` has the unit hash its own app, and until that found every byte the browser keeps a
 *   note of its own (`landedNote`): nobody has looked, or bytes were missing. An answer alone ends the kit's marks, not it.
 * - Before stock 1.02 the sound ROM is checked (jobs/stock.ts): the extra step `sounds`, which `gate` opens.
 */
import { type Link, noMidi } from "jtx-panel-kit/core/link";
import { keep, kept } from "jtx-panel-kit/core/store";
import { sha256 } from "jtx-panel-kit/files/bytes";
import { type Image, type Images, Installer, type Route, type Way } from "jtx-panel-kit/install/installer";
import { type Stream, sendTimed } from "jtx-panel-kit/install/send";
import type { DemoUnit } from "./demo";
import { STOCK_SHA256, V207_SHA256, buildFor, demoStockFile, identifyFile, refuseToSend, updateImage } from "./loader/firmware";
import { UPDATE_MESSAGES, updatePlan } from "./loader/send";
import { V2, type AppPiece, verifyApp } from "./write/stub";
import { type Unit, errorText } from "./unit";

/** The Demo unit takes an update or a recovery this many times faster than the MIDI line. */
export const DEMO_SPEED = 10;
export const NOT_STOCK = "This is V2.07 already: it can be sent, but Alesis' own 1.02 can't be made from it. To go back, choose Alesis' file.";

/** Both images from the owner's file, checked. A finished V2.07 is taken too: then there is no way back in it (`off` is empty). */
export async function imagesOf(name: string, bytes: Uint8Array): Promise<Images> {
  const f = await identifyFile(name, bytes);
  if (f.kind === "stock") return { on: { bytes: await buildFor(f), sum: V207_SHA256 }, off: { bytes, sum: STOCK_SHA256 } };
  if (f.kind === "v207") return { on: { bytes, sum: V207_SHA256 }, off: { bytes: new Uint8Array(0), sum: "" } };
  if (f.kind !== "other") throw new Error("This is the page's made-up demo firmware, for the Demo unit only. It is not Alesis' firmware: a real SR-18 flashed with it would not start. Refused.");
  throw new Error(`This file is neither Alesis' stock 1.02 update (ld32-app-1.02.syx) nor V2.07 (SHA-256 ${f.sha.slice(0, 8)}…). Nothing was done with it.`);
}
async function pretendImages(): Promise<Images> {
  const file = demoStockFile(), image = async (bytes: Uint8Array): Promise<Image> => ({ bytes, sum: await sha256(bytes) });
  return { on: await image(await buildFor(await identifyFile("demo", file))), off: await image(file) };
}

export interface InstallNeeds {
  link(): Link;
  /** the Demo unit to practise on: the one the page is connected to, or a stock one */
  demo(): DemoUnit;
  /** the sound ROM was checked, or its owner overrode it (jobs/stock.ts `stockGate`), and the page has kept the unit since */
  gate(): boolean;
  /** a Recovery broke off, and the unit still holds a part of the sector: it has to be switched off first */
  partHeld(): boolean;
  demoSpeed?: number;
}
export class FirmwareInstaller extends Installer<Stream> {
  constructor(needs: InstallNeeds) {
    let me: Installer<Stream> | null = null; // the steps may be asked for while they are being made
    super(route(needs, () => me));
    me = this;
  }
}
const route = (n: InstallNeeds, self: () => Installer<Stream> | null): Route<Stream> => ({
  name: "sr18-firmware",
  midi: true,
  silent: true,
  blocks: () => UPDATE_MESSAGES,
  firstWritten: 0,
  mostBytes: 1 << 20,
  images: (file) => imagesOf("your file", file),
  pretendImages,
  cant: () => noMidi(), // it practises then
  open: async () => {
    if (n.partHeld()) throw new Error("A Recovery broke off, and the unit still holds a part of the sector: switch it off, and say so in the line at the top.");
    return n.link().stream();
  },
  pretend: (way, pull) => {
    const d = n.demo();
    d.powerCycle("REC");
    return d.stream(pull ? Math.floor(UPDATE_MESSAGES / 2) : Infinity);
  },
  greet: async () => null, // it can't be asked: its owner has said that the screen says Download Ready
  send: async (to, image, watch, _way) => {
    const real = !self()?.practice, no = image.bytes.length ? await refuseToSend(image.bytes, !real) : NOT_STOCK;
    if (no) return { is: "failed", confirmed: 0, written: false, stopped: false, why: no };
    return sendTimed(to, image.bytes, updatePlan(image.bytes, image.sum, real ? 1 : (n.demoSpeed ?? DEMO_SPEED)), watch);
  },
  close: () => undefined,
  again: "Switch it off, hold REC and switch it on: keep REC held until the screen says Download Ready.",
  // read each time the steps are made: on the way to V2.07 there is nothing to check
  get more() {
    return self()?.way !== "off" ? [] : [{
      before: "find" as const,
      step: { id: "sounds" },
      lacks: () => {
        const i = self();
        return i?.practice ? [] : i?.images && !i.images.off.bytes.length ? ["choose Alesis' own 1.02 file"] : n.gate() ? [] : ["check the sound ROM"];
      },
    }];
  },
});

/** "unchecked": V2.07 was sent to the end, and nobody has looked whether every byte landed. "torn": somebody has, and bytes were missing. "stock": Alesis'
 *  own firmware was sent last, so V2.07 shouldn't answer. */
export type LandedNote = "unchecked" | "torn" | "stock";
const NOTE = "sr18-firmware:landed";
let unkept: LandedNote | null = null;
export function landedNote(): LandedNote | null {
  const k = kept(NOTE) ?? unkept;
  return k === "unchecked" || k === "torn" || k === "stock" ? k : null;
}
export function noteLanded(is: LandedNote | null): void {
  unkept = keep(NOTE, is) ? null : is; // refused: for this tab
}
export type Landed = { is: "whole"; bytes: number } | { is: "torn"; bad: AppPiece[] } | { is: "unknown"; why: string };
/** After V2.07 answers: did every byte of it land? The unit hashes its own app, 128 KB at a time (about a second). `torn`: send the whole update again. */
export async function landed(unit: Unit, sent: Uint8Array): Promise<Landed> {
  try {
    const image = updateImage(sent);
    return await unit.job("the new firmware is being checked", async (d) => {
      try {
        const bad = await verifyApp(d, image, V2);
        return bad.length ? { is: "torn", bad } : { is: "whole", bytes: image.length };
      } finally {
        await d.selectBank(0);
      }
    });
  } catch (e) {
    return { is: "unknown", why: errorText(e) };
  }
}
export type { Way };
