/**
 * Recovery: one 128 KB sound-ROM sector put back from the backup in this browser, through the boot loader (Download
 * Ready). For a unit that says "assert" when it starts, after a write that stopped part-way. The backup must pass the
 * same checks as for every write.
 *
 * It goes as an update does (loader/send.ts, the kit's SendJob): from `ready` on the page keeps the unit and sends it
 * nothing else; a send that broke off is done again whole, after a power cycle; and also after a reload the page asks for
 * that first (`needsOff`), since the unit's Download Ready may still hold a part of a block.
 */
import type { Link } from "jtx-panel-kit/core/link";
import { sha256 } from "jtx-panel-kit/files/bytes";
import { SendJob } from "jtx-panel-kit/install/job";
import { type Stream, sendTimed } from "jtx-panel-kit/install/send";
import { Topics } from "jtx-panel-kit/core/topics";
import { demoRom, type DemoUnit } from "./demo";
import { DEMO_SPEED } from "./install";
import { type Place, storeOf } from "./jobs/job";
import { markSoundsChanged } from "./jobs/marks";
import { SECTOR, SOUND_ROM_AT, buildSectorDownload, checkSectorDownload } from "./loader/download";
import { RECOVERY_BLOCKS, recoveryPlan } from "./loader/send";
import { BANK_BYTES, DumpReader, NUM_BANKS } from "./rom/dumpstore";
import { letGoOf } from "./rom/files";
import { safetyCopy, safetyText } from "./rom/sums";

export const DEFAULT_SECTOR = 0x480000;
/** How many sound-ROM sectors there are (0x80000 up to the end of the 32 MB flash). */
export const SOUND_SECTORS = (NUM_BANKS * BANK_BYTES - SOUND_ROM_AT) / SECTOR;
export const recoverySectors = (): number[] => Array.from({ length: SOUND_SECTORS }, (_, i) => SOUND_ROM_AT + i * SECTOR);
/**
 * A sound-ROM sector in a player's words: its number among the 252 (from 1) and the bank of the ROM backup it is in
 * (two digits, as the backup's bank grid shows them), e.g. "sector 13 of 252 (bank 02)". The flash address goes only
 * in a secondary line, the file name and the MIDI log.
 */
export const sectorWords = (s: number): string =>
  `sector ${(s - SOUND_ROM_AT) / SECTOR + 1} of ${SOUND_SECTORS} (bank ${String(Math.floor(s / BANK_BYTES)).padStart(2, "0")})`;

/** One sector's recovery file, made from the backup and checked. */
export interface Rebuilt {
  sector: number;
  syx: Uint8Array;
  sha: string;
  /** whose backup it is from */
  label: string;
  demo: boolean;
}
/** Rejects in words: no complete backup, or the Demo unit's for a real unit. */
export async function rebuild(p: Place, sector: number): Promise<Rebuilt> {
  const store = storeOf(p);
  try {
    const gate = await safetyCopy(store);
    if (!gate.ok) throw new Error(`Not built: ${safetyText(gate)}`);
    const { read } = await DumpReader.open(store);
    if (!p.demo) {
      // The Demo unit's backup is made-up sound data: never write it into a real unit, whatever it is labelled.
      const demoToc = demoRom().subarray(SOUND_ROM_AT, SOUND_ROM_AT + SECTOR);
      if ((await sha256(await read(SOUND_ROM_AT, SECTOR))) === (await sha256(demoToc)))
        throw new Error("Not built: this is the Demo unit's backup (made-up sounds), not a real SR-18's. Choose your unit's own backup in Backup & restore.");
    }
    const syx = await buildSectorDownload(read, sector);
    checkSectorDownload(syx);
    return { sector, syx, sha: await sha256(syx), label: p.label, demo: p.demo };
  } finally {
    await letGoOf(store);
  }
}

const OTHER = "This sector was made for another unit, or under another name. Make it again.";
export class Recovery {
  readonly job: SendJob;
  /** the unit is kept for it: its owner puts it in Download Ready, or sends, or has to switch it off */
  open = false;
  /** why it can't begin just now */
  said = "";
  private readonly topics = new Topics<"state">();
  private hold: (() => void) | null = null;
  private hush: { is: string; end(): void; still: Promise<void> } | null = null;
  private powerOn = false;
  private fresh = false;
  private practice = false;
  /** the unit it was begun for */
  private place: Place | null = null;
  /** from the click until the first block: the backup is looked at once more */
  looking = false;

  constructor(private readonly link: Link, private readonly speed = DEMO_SPEED) {
    this.job = new SendJob({ name: "sr18-recovery", blocks: RECOVERY_BLOCKS, firstWritten: 0, silent: true, parts: true, tell: () => this.tell() });
    void this.job.ready.then(() => this.settle());
  }
  on(fn: () => void) {
    return this.topics.on("state", fn);
  }
  private tell() {
    this.settle();
    this.topics.tell("state");
  }
  /** A recovery broke off, and the real unit hasn't been off since: nothing may be sent to it, not even a question. Also while this tab
   *  practises on the demo unit: that changes nothing in the real one. */
  get needsOff(): boolean {
    return this.job.begun && !this.fresh && !(this.job.running && !this.practice);
  }
  /** The same, of the unit that this is about just now. */
  get mustGo(): boolean {
    return !this.practice && this.needsOff;
  }
  /** Its owner says that the unit was switched off since. */
  wasOff(): void {
    this.fresh = true;
    this.job.wasOff();
    this.tell();
  }

  /** Keep the unit for it. False: something else has it (`said`). */
  begin(p: Place, b: Rebuilt): boolean {
    // hushed: an install broke off, or a sector, and the unit still holds a part of it
    this.said = this.link.holds ? this.link.notNow(this.link.holds) : !p.demo && this.link.hushed ? `Not now: ${this.link.hushed}.`
      : b.demo !== p.demo || b.label !== p.label ? OTHER : "";
    if (!this.said && this.looking) this.said = "Not now: the backup is being looked at. Try again in a moment.";
    if (this.said) return this.tell(), false;
    this.practice = p.demo;
    this.place = { ...p };
    this.job.use(!p.demo);
    this.job.reset();
    // A recovery rewrites a sound-ROM sector: going back to stock waits for a check that finds it all factory.
    markSoundsChanged(p);
    this.open = true;
    this.tell();
    return true;
  }
  /** The unit's screen says Download Ready, by its owner's word: send. `demo`: into that unit, in place of the page's MIDI ports. */
  async send(b: Rebuilt, demo: DemoUnit | null): Promise<void> {
    const p = this.place;
    if (!this.open || !p || this.job.running || this.looking || this.mustGo) return;
    const no = (why: string) => void ((this.said = why), this.tell());
    if (!demo !== !this.practice || b.demo !== p.demo || b.label !== p.label) return no(OTHER);
    // the backup may be another one by now, or gone: what goes out must be what it holds
    this.looking = true;
    this.tell();
    try {
      if ((await rebuild(p, b.sector)).sha !== b.sha) return no("Nothing was sent: the backup has changed since the sector was made. Make it again.");
    } catch (e) {
      return no(`Nothing was sent. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.looking = false;
      this.tell();
    }
    await this.hush?.still;
    if (!this.open || this.place !== p || this.job.running || this.mustGo) return; // given up meanwhile, or begun anew: that one has its own word to give
    let to: Stream | null = null;
    if (demo) to = demo.stream();
    else if (!(to = this.link.stream())) return void ((this.said = this.link.cantStream ?? ""), this.tell());
    this.said = "";
    this.job.reset();
    const plan = await recoveryPlan(b.syx, demo ? this.speed : 1), way = to;
    if (this.place !== p) return;
    await this.job.run((w) => sendTimed(way, b.syx, plan, w));
    this.fresh = false;
    this.tell();
  }
  /** Over, or given up: the page may have the unit again. After a send its owner has first switched it off and on. */
  end(): void {
    if (this.job.running) return;
    this.open = false;
    this.place = null;
    this.job.reset();
    if (this.practice) (this.practice = false), this.job.use(true); // from now on it is the real unit's again
    this.tell();
  }

  /** What the rest of the page may do just now. */
  private settle() {
    const { running } = this.job, real = !this.practice;
    if (this.job.elsewhere || !this.job.begun) this.fresh = false; // what breaks off from now on, in another tab too, needs a word of its own
    const hold = this.open || running, power = running && real;
    if (hold !== !!this.hold || (hold && power !== this.powerOn)) {
      const was = this.hold;
      this.hold = hold ? this.link.hold(running ? "a sector is being put back" : "the Recovery keeps the unit", { powerOn: power }) : null;
      this.powerOn = power;
      was?.();
    }
    const hush = real && (this.open || running) ? "the unit is in Download Ready, or about to be" : this.needsOff ? "a recovery broke off, and the unit has to be switched off first" : "";
    if (hush !== (this.hush?.is ?? "")) {
      const was = this.hush;
      this.hush = hush ? { is: hush, ...this.link.hush(hush) } : null; // the new one before the old one goes: no gap
      was?.end();
    }
  }
}
