/** A Drum Set of the owner's own samples: the files on the pads, the plan made from them, and the write. */
import { toMono22k } from "../formats/wavread";
import { type DrumSetJob, type UnitReady, type WriteEnd, type WriteStep, lookAtUnit, writeDrumSet } from "../jobs/soundrom";
import { type BankBuild, BankError, PADS, buildBank } from "../plan/bank";
import { type Impact, impact } from "../plan/impact";
import { type PadEntry, kb, padBank, padEntry } from "../plan/pads";
import { padName } from "../panel/layout";
import { DumpReader } from "../rom/dumpstore";
import { type Sample, SoundRom, sampleUsers } from "../rom/soundrom";
import { errorText } from "../unit";
import { DEFAULT_STUB, type Stub } from "../write/stub";
import type { DrumSetBuild, Files } from "./files";
import { Connection, Task } from "./task";
import type { Capture } from "./user";

export interface Planned { build: BankBuild; impact: Impact; samples: Sample[]; users: Map<string, string[]>; keep: Set<string> }
export const WORD = "ERASE";
const PLAN_MS = 150;

/** "DRUM pad 1 (Kick)", "PERC pad 4 (on the HiHat pad)": the printed names are the DRUM bank's. */
export function padText(pad: number): string {
  const { bank, n } = padBank(pad);
  return bank === "DRUM" ? `DRUM pad ${n} (${padName(n)})` : `PERC pad ${n} (on the ${padName(n)} pad)`;
}
/** A file's name as the build will carry it: a .wav, without folders. */
function wavName(name: string): string {
  const base = name.split(/[\\/]/).pop() || "sample";
  return /\.wav$/i.test(base) ? base : `${base.replace(/\.[^.]*$/, "")}.wav`;
}
const buildOfPlan = (b: BankBuild): DrumSetBuild => ({
  label: "bank", files: b.files, kit: b.plan.kit, name: b.plan.name, sectors: b.plan.sectors.length,
  pads: b.plan.pads.map((p) => ({ pad: p.pad, host: p.host, slot: p.slot, wav: b.files.get(p.file) as Uint8Array })),
});

export class DrumSets extends Task<DrumSets> {
  pads: ReadonlyMap<number, PadEntry> = new Map();
  kit = 0;
  name = "BANK";
  /** factory samples chosen by hand, by pad */
  pins: ReadonlyMap<number, string> = new Map();
  converting: readonly number[] = [];
  padNote = "";

  planned: Planned | null = null;
  planning = false;
  planNote = "";

  stub: Stub = DEFAULT_STUB;
  ready: UnitReady | null = null;
  checking = false;
  /** ticked: no copy of the patterns and songs is needed; nothing else plays the unit */
  skip = false;
  alone = false;
  typed = "";

  step: WriteStep | null = null;
  end: WriteEnd | null = null;
  /** what was written, once it is */
  done: DrumSetBuild | null = null;
  private stopper = new AbortController();
  private turn = 0;
  private planOf = "";

  constructor(private readonly files: Files, private readonly capture: Capture) {
    super(files.m);
    new Connection(this.m, () => this.set({ ready: null, skip: false, alone: false, typed: "" }));
    files.on(() => {
      const of = `${files.version} ${files.ok}`;
      if (of !== this.planOf) (this.planOf = of), this.plan();
      this.tell();
    });
  }

  // ---- the pads
  private put(pads: Map<number, PadEntry>, unpin: readonly number[] = []) {
    const pins = new Map(this.pins);
    for (const p of unpin) pins.delete(p);
    this.set({ pads, pins });
    this.plan();
  }
  /** Files dropped on a pad: that one, and the empty ones after it. */
  async take(start: number, given: readonly File[]): Promise<void> {
    if (this.locked) return;
    const pads = new Map(this.pads), free: number[] = [], files = [...given].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (let p = start; p <= PADS && free.length < files.length; p++) if (p === start || !pads.has(p)) free.push(p);
    for (const [i, p] of free.entries()) pads.set(p, padEntry(wavName((files[i] as File).name), new Uint8Array(await (files[i] as File).arrayBuffer())));
    this.padNote = files.length > free.length ? `${files.length - free.length} file(s) left out: no empty pad is left after pad ${start}.` : "";
    this.put(pads, free);
  }
  takeEmpty(files: readonly File[]): Promise<void> {
    return this.take(Array.from({ length: PADS }, (_, i) => i + 1).find((p) => !this.pads.has(p)) ?? 1, files);
  }
  /** To another pad; a file that is there comes back in exchange. */
  move(from: number, to: number): void {
    const a = this.pads.get(from), b = this.pads.get(to), pads = new Map(this.pads);
    if (from === to || !a || this.locked) return;
    pads.set(to, a);
    if (b) pads.set(from, b);
    else pads.delete(from);
    this.put(pads, [from, to]);
  }
  remove(pad: number): void {
    const pads = new Map(this.pads);
    if (!this.locked && pads.delete(pad)) this.put(pads, [pad]);
  }
  async convert(which: readonly number[]): Promise<void> {
    if (this.locked || this.converting.length) return;
    this.set({ converting: which, padNote: "" });
    const pads = new Map(this.pads), done: number[] = [], failed: string[] = [];
    for (const p of which) {
      const e = pads.get(p);
      if (!e) continue;
      try {
        pads.set(p, padEntry(wavName(e.name), await toMono22k(e.original), e.original, true));
        done.push(p);
      } catch {
        failed.push(`${e.name} (${padText(p)}) isn't audio that this browser can read: take it off`);
        pads.set(p, { ...e, unreadable: true });
      }
    }
    this.converting = [];
    this.padNote = failed.length ? `Not converted: ${failed.join("; ")}.` : "";
    this.put(pads, done);
  }
  undo(pad: number): void {
    const e = this.pads.get(pad);
    if (e && !this.locked) this.put(new Map(this.pads).set(pad, padEntry(e.name, e.original)), [pad]);
  }
  pin(pad: number, slot: string | null): void {
    const pins = new Map(this.pins);
    if (slot) pins.set(pad, slot);
    else pins.delete(pad);
    this.set({ pins });
    this.plan();
  }
  called(v: { kit?: number; name?: string }): void {
    if (this.locked) return;
    this.set(v);
    this.plan();
  }
  /** While a write runs, or one that stopped has to be finished first, the pads stay as they are. */
  get locked() {
    return !!this.step || !!this.files.drumset;
  }

  // ---- the plan
  /** Made again whenever the pads, the name, a choice or the backup changed. */
  private plan(): void {
    const turn = ++this.turn, bad = [...this.pads].filter(([, e]) => e.problem);
    if (!this.pads.size || bad.length) {
      const fixable = bad.some(([, e]) => !e.unreadable);
      return this.set({
        planned: null, planning: false,
        planNote: bad.length ? `Not planned: ${bad.map(([p, e]) => `${padText(p)} has ${e.name}, ${e.problem}`).join("; ")}. ${fixable ? "Convert it to 22 kHz mono, or take it off." : "Take it off."}` : "",
      });
    }
    this.set({ planning: true, planNote: "" });
    setTimeout(() => void (turn === this.turn && this.make(turn)), PLAN_MS);
  }
  private async make(turn: number): Promise<void> {
    let planned: Planned | null = null, planNote = "";
    const reader = await DumpReader.open(this.m.stores.open(this.m.label)).catch(() => null);
    if (!reader || !this.files.ok) planNote = "No whole ROM backup of this unit in this browser: the plan is made from it.";
    else try {
      const given = new Map([...this.pads].map(([p, e]) => [p, { source: `pads/${e.name}`, bytes: e.bytes }]));
      const build = await buildBank(reader.read, given, { kit: this.kit, name: this.name || "BANK", override: new Map(this.pins) }, "bank");
      const rom = new SoundRom(reader.read), sounds = await rom.sounds(true), samples = await rom.samples(), users = await sampleUsers(rom, sounds);
      const ids = new Map(sounds.map((s) => [s.name, s.sampleIds]));
      planned = { build, impact: impact(build.plan, users), samples, users, keep: new Set([...(ids.get(build.plan.filler) ?? []), ...(ids.get(build.plan.bass) ?? [])]) };
    } catch (e) {
      planNote = e instanceof BankError ? await this.inWords(e, reader) : `Not planned: ${errorText(e)}`;
    }
    if (turn === this.turn) this.set({ planned, planNote, planning: false, ready: null });
  }
  private async inWords(e: BankError, reader: DumpReader): Promise<string> {
    if (!e.message.startsWith("no factory slot big enough")) return e.message;
    const largest = await new SoundRom(reader.read).samples().then((all) => Math.max(0, ...all.map((s) => s.length)), () => 0);
    const named = [...e.message.matchAll(/(\d\d)_\S+?\.wav \(\d+ B\)/gi)].map((x) => { const pad = Number(x[1]), f = this.pads.get(pad); return f ? `${f.name} (${kb(f.bytes.length)}, ${padText(pad)})` : x[0]; });
    return `Too big to fit: ${named.join(", ") || "a file"}. ${largest ? `The largest factory sample that a file can replace is ${kb(largest)}. ` : ""}Shorten the file (or convert it to 22 kHz mono, which halves a 44.1 kHz one), or use fewer or shorter files.`;
  }

  // ---- the write
  /** What would be written: the one that stopped, or the plan. */
  get job(): DrumSetBuild | null {
    return this.files.drumset ? this.files.drumset.build : this.planned && !this.planning ? buildOfPlan(this.planned.build) : null;
  }
  private get files_(): DrumSetJob | null {
    const j = this.job;
    return j && { label: j.label, files: j.files };
  }
  async look(): Promise<void> {
    const p = this.m.place, job = this.files_;
    if (!p || !job || this.checking || this.step) return;
    this.set({ checking: true, ready: null });
    const ready = await lookAtUnit(p, job, this.stub);
    this.set({ checking: false, ready: this.m.place?.unit === p.unit ? ready : null });
  }
  /** What is still to be done before the write, in words. */
  get missing(): string[] {
    const out: string[] = [];
    if (!this.m.place) out.push("connect a unit");
    if (!this.files.ok) out.push("a whole ROM backup");
    if (!this.capture.whole && !this.skip) out.push("your patterns and songs saved, or the skip");
    if (!this.ready?.ok) out.push("the check that the unit is ready");
    if (!this.alone) out.push("the tick about other MIDI devices");
    if (this.typed.trim() !== WORD) out.push(`${WORD} typed`);
    return out;
  }
  async write(): Promise<void> {
    const p = this.m.place, job = this.job;
    if (!p || !job || this.step || this.checking || !this.free || this.missing.length) return;
    this.stopper = new AbortController();
    this.set({ step: { step: "preparing", what: "Checking the ROM backup…" }, end: null, done: null });
    const end = await writeDrumSet(p, { label: job.label, files: job.files }, { tell: (step) => this.set({ step }), stop: this.stopper.signal, stub: this.stub });
    if (end.end === "done") this.files.drumset = null; // its journal is closed
    // a second write is a second word
    this.set({ step: null, end, done: end.end === "done" ? job : null, ready: null, typed: "" });
    this.m.tell("files");
  }
  stop(): void {
    this.stopper.abort();
  }
  another(): void {
    this.set({ pads: new Map(), pins: new Map(), end: null, done: null, skip: false, alone: false });
    this.plan();
  }
}
