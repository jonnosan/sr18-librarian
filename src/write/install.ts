/**
 * The sample bank into the sound ROM (`install`), back to the factory sound ROM (`factoryRom`), and the check that it
 * is factory with no backup at hand (`checkFactory`). Port of jtx-remote `sr18_writer.plan_install`, `known_images`,
 * `install`, `factory_rom`, `check_factory` with the foreign-dump guard (`_explained`, `ForeignDump`);
 * vectors/factory.json holds check_factory's; vectors/install.json holds their frames, logs and final NOR to the Python's for
 * both stubs, an earlier song with and without `was`, a stopped run run again, a foreign sector, a note arriving
 * mid-write, and factoryRom.
 *
 * - Every changed sector is a read-modify-write on the unit (`rmwSector`); the sound directory's sector goes last.
 * - **Foreign-dump guard:** before anything is written, every sound-ROM sector that differs from the dump must be
 *   explained: this plan's image, an earlier build's (`was`), or a stopped run of either (each 32 KB piece the
 *   target's, the dump's or erased: 4 hashes on the unit). More than `putBack` unexplained sectors raise
 *   ForeignDump listing them, and nothing is written: the dump may be another unit's or another sound ROM's.
 * - A sector of an earlier song (stale, not in this plan) is put back to the dump first.
 *
 * An upload set is what `sr18 install BUILD --dump D` reads: slots.tsv, the WAVs it names and keymaps_nor.tsv.
 */
import { readTsv } from "../plan/bank";
import type { FactorySet } from "../rom/factory";
import { sampleBlob } from "../formats/wavread";
import { SoundRom, type Reader } from "../rom/soundrom";
import { hash16 } from "./hash";
import { hx, hx9, rmwSector, wallClock, type SectorNote } from "./sector";
import {
  DESC,
  NOR_END,
  SECTOR,
  SOUNDROM_LO,
  STAGE,
  TOC_SECTOR,
  V1,
  WriteError,
  loadWriter,
  norHash,
  peekSector,
  type Stub,
  type StubHost,
} from "./stub";

export class ForeignDump extends WriteError {
  constructor(
    msg: string,
    readonly sectors: number[],
  ) {
    super(msg);
    this.name = "ForeignDump";
  }
}

/** A build's files: slots.tsv, keymaps_nor.tsv and the WAVs slots.tsv names. */
export interface UploadSet {
  label: string;
  slotsTsv: string;
  keymapsTsv: string;
  file(name: string): Uint8Array | undefined;
}

/** An upload set from a build folder's files (the bank builder's output, or a folder the user drops). */
export function uploadSet(label: string, files: Map<string, Uint8Array>): UploadSet {
  const text = (n: string) => {
    const b = files.get(n);
    if (!b) throw new WriteError(`${label}: no ${n}`);
    return new TextDecoder().decode(b);
  };
  return { label, slotsTsv: text("slots.tsv"), keymapsTsv: text("keymaps_nor.tsv"), file: (n) => files.get(n) };
}

export interface Edit {
  flash: number;
  bytes: Uint8Array;
  label: string;
}

export interface InstallPlan {
  /** [sector base, target bytes], the sound directory's sector last. */
  sectors: [number, Uint8Array][];
  edits: Edit[];
}

function cmpBytes(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return (a[i] as number) - (b[i] as number);
  return a.length - b.length;
}

function fromHex(s: string): Uint8Array {
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) throw new WriteError(`not hex: ${s.slice(0, 16)}...`);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

/** The sectors to write and the edits, from the dump and a build. */
export async function planInstall(read: Reader, up: UploadSet): Promise<InstallPlan> {
  const slots = new Map((await new SoundRom(read).samples()).map((s) => [s.id, s]));
  const edits: Edit[] = [];
  for (const r of readTsv(up.slotsTsv)) {
    const s = slots.get(r.slot ?? "");
    if (!s) throw new WriteError(`slot ${r.slot} (${r.file}) is not a factory sample`);
    const wav = up.file(r.file ?? "");
    if (!wav) throw new WriteError(`${up.label}/${r.file}: no such file`);
    const blob = sampleBlob(`${up.label}/${r.file}`, wav, s.length);
    // a stereo sample written this way played at half pitch on a unit (24 Dec 2026)
    if (blob[6] !== 1)
      throw new WriteError(`${r.file}: ${blob[6]} channels; a stereo sample written this way played at half pitch on a unit, so it is refused`);
    if (blob.length !== parseInt(r.bytes ?? "", 10)) throw new WriteError(`${r.file}: ${blob.length} B built, slots.tsv says ${r.bytes}`);
    edits.push({ flash: s.flash, bytes: blob, label: `sample ${r.file} -> ${s.id}` });
  }
  for (const r of readTsv(up.keymapsTsv)) {
    const desc = fromHex(r.descriptor ?? "");
    if (desc.length !== DESC) throw new WriteError(`keymap ${r.sound}: ${desc.length} B, not ${DESC}`);
    edits.push({ flash: parseInt(r.flash ?? "", 16), bytes: desc, label: `keymap ${r.sound}` });
  }
  edits.sort((a, b) => a.flash - b.flash || cmpBytes(a.bytes, b.bytes) || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  for (let i = 0; i + 1 < edits.length; i++) {
    const [e1, e2] = [edits[i] as Edit, edits[i + 1] as Edit];
    if (e1.flash + e1.bytes.length > e2.flash) throw new WriteError(`overlap: ${e1.label} runs into ${e2.label}`);
  }
  if (edits.length && (edits[0] as Edit).flash < SOUNDROM_LO) throw new WriteError(`${(edits[0] as Edit).label} is below the sound ROM; refused`);
  const targets = new Map<number, Uint8Array>();
  for (const { flash, bytes } of edits) {
    for (let s = Math.floor(flash / SECTOR) * SECTOR; s < flash + bytes.length; s += SECTOR) {
      let t = targets.get(s);
      if (!t) targets.set(s, (t = Uint8Array.from(await read(s, SECTOR))));
      const lo = Math.max(flash, s);
      const hi = Math.min(flash + bytes.length, s + SECTOR);
      t.set(bytes.subarray(lo - flash, hi - flash), lo - s);
    }
  }
  const order = [...targets.keys()].filter((s) => s !== TOC_SECTOR).sort((a, b) => a - b);
  if (targets.has(TOC_SECTOR)) order.push(TOC_SECTOR);
  return { sectors: order.map((s) => [s, targets.get(s) as Uint8Array]), edits };
}

/** hash -> sector image, for every sector of the given earlier builds: such a sector needn't be read back over MIDI. */
export async function knownImages(read: Reader, builds: UploadSet[]): Promise<Map<number, Uint8Array>> {
  const out = new Map<number, Uint8Array>();
  for (const up of builds) for (const [, img] of (await planInstall(read, up)).sectors) out.set(hash16(img), img);
  return out;
}

/**
 * sector base -> [image], for every sector of the given earlier builds: what a run of one of them that stopped
 * part-way may have left there (the foreign-dump guard's pieces). jtx-remote `known_sectors`.
 */
export async function knownSectors(read: Reader, builds: UploadSet[]): Promise<Map<number, Uint8Array[]>> {
  const out = new Map<number, Uint8Array[]>();
  for (const up of builds) {
    for (const [s, img] of (await planInstall(read, up)).sectors) out.set(s, [...(out.get(s) ?? []), img]);
  }
  return out;
}

async function base(d: StubHost, sabs: number, known: Map<number, Uint8Array>, stub: Stub): Promise<Uint8Array> {
  return known.get(await norHash(d, sabs, SECTOR, stub)) ?? peekSector(d, sabs, SECTOR, stub);
}

export const FF_PIECE = hash16(new Uint8Array(STAGE).fill(0xff));

/**
 * Whether the unit's sector at `sabs` (hash `h`, not the dump's) is one we can account for: an earlier build's image
 * (`known`), or a run that stopped part-way through writing one of `wants` (each 32 KB piece is then that image's
 * piece or erased). Stops at the first piece that is neither, as the Python's all() does.
 */
async function explained(d: StubHost, sabs: number, h: number, known: Map<number, Uint8Array>, wants: Uint8Array[], stub: Stub): Promise<boolean> {
  if (known.has(h)) return true;
  for (let o = 0; o < SECTOR; o += STAGE) {
    const ok = new Set([...wants.map((w) => hash16(w.subarray(o, o + STAGE))), FF_PIECE]);
    if (!ok.has(await norHash(d, sabs + o, STAGE, stub))) return false;
  }
  return true;
}

function refuseForeign(unknown: number[], putBack: number, verb: string): void {
  if (unknown.length <= putBack) return;
  const shown = unknown.slice(0, 16).map(hx).join(", ") + (unknown.length > 16 ? " ..." : "");
  throw new ForeignDump(
    `${unknown.length} sound-ROM sector(s) differ from the dump and from everything this ${verb} knows of: ${shown}. ` +
      `Nothing written. If the dump is another unit's or another sound ROM's, putting those sectors 'back' from it ` +
      `would write its bytes into this unit: use this unit's own dump. If an earlier song left them, name its ` +
      `build with --was; if you know they are yours to put back, allow them with --put-back ${unknown.length}.`,
    unknown,
  );
}

export interface InstallOptions {
  log?: (line: string) => void;
  /** Earlier builds whose sectors may be on the unit (recognised by hash instead of read back). */
  was?: UploadSet[];
  stub?: Stub;
  /** How many unexplained sectors may be put back from the dump (the foreign-dump guard's allowance). */
  putBack?: number;
  /**
   * Sectors this unit's write-ahead journal records as erased and never verified: not counted by the guard (a power
   * cut or a failed verify can leave a piece that is neither the target's nor erased). jtx-remote `allow`.
   */
  allow?: number[];
  /** The end of the sound ROM scanned (the tests' small ROMs); NOR_END by default. */
  norEnd?: number;
  clock?: () => number;
  /** The write-ahead journal: told about each sector before its erase and once it is verified. */
  journal?: (note: SectorNote) => Promise<void> | void;
  shouldStop?: () => boolean;
  progress?: (event: InstallEvent) => Promise<void> | void;
}

export type InstallEvent =
  | { kind: "scan"; sector: number; of: number }
  | { kind: "sector"; k: number; of: number; sector: number }
  | { kind: "piece"; sector: number; piece: number };

const range = (lo: number, hi: number, step: number) => {
  const out: number[] = [];
  for (let x = lo; x < hi; x += step) out.push(x);
  return out;
};

/** A reader that keeps hash16 of each dump sector it has read. */
function dumpSectors(read: Reader): (s: number) => Promise<[Uint8Array, number]> {
  const cache = new Map<number, [Uint8Array, number]>();
  return async (s) => {
    let c = cache.get(s);
    if (!c) {
      const b = await read(s, SECTOR);
      cache.set(s, (c = [b, hash16(b)]));
    }
    return c;
  };
}

/**
 * Write the bank into the sound ROM. Any sound-ROM sector that differs from both the dump and this plan (an
 * earlier song's) is put back to the dump first; `was` names the earlier builds, so their sectors are recognised
 * by hash instead of read back. The unit plays the new samples after a power-cycle.
 */
export async function install(d: StubHost, read: Reader, up: UploadSet, opts: InstallOptions = {}): Promise<void> {
  const stub = opts.stub ?? V1;
  const log = opts.log ?? (() => {});
  const clock = opts.clock ?? wallClock;
  const norEnd = opts.norEnd ?? NOR_END;
  const so = { log, stub, clock, journal: opts.journal, shouldStop: opts.shouldStop,
    progress: (sector: number, piece: number) => opts.progress?.({ kind: "piece", sector, piece }) };
  const { sectors: plan, edits } = await planInstall(read, up);
  const known = await knownImages(read, opts.was ?? []);
  const earlier = await knownSectors(read, opts.was ?? []);
  const allow = new Set(opts.allow ?? []);
  const dump = dumpSectors(read);
  await loadWriter(d, stub);
  const target = new Map(plan);
  const t0 = clock();
  log(
    `${edits.filter((e) => e.label.startsWith("sample")).length} samples + ${edits.filter((e) => e.label.startsWith("keymap")).length} ` +
      `keymaps in ${plan.length} sectors. Checking every sound-ROM sector on the unit ...`,
  );
  const stale: number[] = [];
  const hashes = new Map<number, number>();
  const all = range(SOUNDROM_LO, norEnd, SECTOR);
  for (const sabs of all) {
    const h = await norHash(d, sabs, SECTOR, stub);
    hashes.set(sabs, h);
    const t = target.get(sabs);
    if (h !== (await dump(sabs))[1] && (t === undefined || h !== hash16(t))) stale.push(sabs);
    await opts.progress?.({ kind: "scan", sector: sabs, of: all.length });
  }
  const unknown: number[] = [];
  for (const s of stale) {
    if (allow.has(s)) continue;
    const wants = [(await dump(s))[0], ...(target.has(s) ? [target.get(s) as Uint8Array] : []), ...(earlier.get(s) ?? [])];
    if (!(await explained(d, s, hashes.get(s) as number, known, wants, stub))) unknown.push(s);
  }
  refuseForeign(unknown, opts.putBack ?? 0, "install");
  const todo: number[] = [];
  for (const [s, img] of plan) if ((await norHash(d, s, SECTOR, stub)) !== hash16(img)) todo.push(s);
  log(
    `  ${todo.length} sector(s) to write, ${stale.filter((s) => !target.has(s)).length} of an earlier song to put ` +
      `back (${(clock() - t0).toFixed(0)} s)`,
  );
  for (const sabs of stale.filter((s) => !target.has(s) && s !== TOC_SECTOR)) {
    await rmwSector(d, sabs, (await dump(sabs))[0], await base(d, sabs, known, stub), so);
  }
  for (const [i, sabs] of todo.entries()) {
    const h = await norHash(d, sabs, SECTOR, stub);
    const [dumpImg, dumpHash] = await dump(sabs);
    const b = h === dumpHash ? dumpImg : await base(d, sabs, known, stub);
    log(`[${i + 1}/${todo.length}] ${hx9(sabs)}${sabs === TOC_SECTOR ? "  (sound directory)" : ""}`);
    await opts.progress?.({ kind: "sector", k: i + 1, of: todo.length, sector: sabs });
    await rmwSector(d, sabs, target.get(sabs) as Uint8Array, b, so);
  }
  if (stale.includes(TOC_SECTOR) && !target.has(TOC_SECTOR)) {
    await rmwSector(d, TOC_SECTOR, (await dump(TOC_SECTOR))[0], await base(d, TOC_SECTOR, known, stub), so);
  }
  if (stub === V1) await d.selectBank(0);
  log(`done in ${(clock() - t0).toFixed(0)} s. The unit plays the new samples after a power-cycle.`);
}

/**
 * sector base -> the unit's hash16 of it, for every sound-ROM sector (SOUNDROM_LO up to `norEnd`), the stub loaded
 * already: what `factoryRom` compares with a backup and `checkFactory` with a known factory set. jtx-remote
 * `sound_rom_hashes`. `each(sector, k, n)` after each sector (k from 1).
 */
export async function soundRomHashes(
  d: StubHost,
  stub: Stub,
  norEnd: number,
  each?: (sector: number, k: number, n: number) => Promise<void> | void,
): Promise<Map<number, number>> {
  const hashes = new Map<number, number>();
  const all = range(SOUNDROM_LO, norEnd, SECTOR);
  for (const [i, s] of all.entries()) {
    hashes.set(s, await norHash(d, s, SECTOR, stub));
    await each?.(s, i + 1, all.length);
  }
  return hashes;
}

/** What `checkFactory` found: every sector the set's; the ones that are not; most differ (another sound ROM). */
export interface FactoryReport {
  matches: boolean;
  differ: number[];
  unknown: boolean;
}

export interface CheckFactoryOptions {
  stub?: Stub;
  log?: (line: string) => void;
  /** The end of the sound ROM swept (the tests' small ROMs); NOR_END by default. */
  norEnd?: number;
  clock?: () => number;
  /** After each sector: k of n (k from 1). */
  progress?: (k: number, n: number) => Promise<void> | void;
}

/**
 * Is the unit's sound ROM factory? Each sound-ROM sector hashed on the unit (as `factoryRom` does) against a known
 * factory set's hashes (`table`: SOUNDROM_V106D for a real unit, or the unit's own backup), so no backup is needed.
 * Read only. The check before going back to stock 1.02, which has no monitor: after it the sound ROM can no longer be
 * put back. `unknown`: most sectors differ, so this is another sound ROM (another version, or another unit's banks),
 * not edits to this one. jtx-remote `check_factory`.
 */
export async function checkFactory(d: StubHost, table: FactorySet, opts: CheckFactoryOptions = {}): Promise<FactoryReport> {
  const stub = opts.stub ?? V1;
  const log = opts.log ?? (() => {});
  const clock = opts.clock ?? wallClock;
  const all = range(SOUNDROM_LO, opts.norEnd ?? NOR_END, SECTOR);
  if (table.hashes.length !== all.length) {
    throw new WriteError(`${table.name}: ${table.hashes.length} sector hashes, the sound ROM has ${all.length}`);
  }
  await loadWriter(d, stub);
  const t0 = clock();
  const hashes = await soundRomHashes(d, stub, opts.norEnd ?? NOR_END, (_s, k, n) => opts.progress?.(k, n));
  const want = new Map(all.map((s, i) => [s, table.hashes[i]]));
  let differ = all.filter((s) => hashes.get(s) !== want.get(s));
  const unknown = 2 * differ.length > all.length;
  const first = differ.length;
  if (differ.length && !unknown) {
    // Each differing sector is hashed once more before it counts: with v1 a note between the host's latch poke and
    // the hash moves the bank, and a factory unit must not fail on that. It can't make a false match (that takes a
    // hash16 collision with the factory sector).
    const again: number[] = [];
    for (const s of differ) if ((await norHash(d, s, SECTOR, stub)) !== want.get(s)) again.push(s);
    differ = again;
  }
  if (stub === V1) await d.selectBank(0);
  log(
    `${all.length - differ.length} of ${all.length} sound-ROM sectors match ${table.name}` +
      `${unknown ? "; most differ: not this sound ROM" : ""}` +
      `${first > differ.length ? `; ${first - differ.length} matched when hashed again` : ""}` +
      ` (${(clock() - t0).toFixed(0)} s)`,
  );
  return { matches: differ.length === 0, differ, unknown };
}

export interface FactoryOptions extends InstallOptions {
  go?: boolean;
}

/**
 * Every sound-ROM sector that differs from the dump is put back to it (`go`; otherwise report only). With `go`,
 * more than `putBack` sectors that neither an earlier build (`was`) nor a stopped run (of putting back, or of one of
 * those builds) explains, and that `allow` does not name, raise ForeignDump before anything is written. Returns
 * the sectors that differed.
 */
export async function factoryRom(d: StubHost, read: Reader, opts: FactoryOptions = {}): Promise<number[]> {
  const stub = opts.stub ?? V1;
  const log = opts.log ?? (() => {});
  const clock = opts.clock ?? wallClock;
  const norEnd = opts.norEnd ?? NOR_END;
  const so = { log, stub, clock, journal: opts.journal, shouldStop: opts.shouldStop,
    progress: (sector: number, piece: number) => opts.progress?.({ kind: "piece", sector, piece }) };
  const known = await knownImages(read, opts.was ?? []);
  const earlier = await knownSectors(read, opts.was ?? []);
  const allow = new Set(opts.allow ?? []);
  const dump = dumpSectors(read);
  await loadWriter(d, stub);
  const t0 = clock();
  const hashes = await soundRomHashes(d, stub, norEnd, (s, _k, n) => opts.progress?.({ kind: "scan", sector: s, of: n }));
  const bad: number[] = [];
  for (const [s, h] of hashes) if (h !== (await dump(s))[1]) bad.push(s);
  log(`${bad.length} sound-ROM sector(s) differ from the dump (${(clock() - t0).toFixed(0)} s)`);
  if (opts.go) {
    const unknown: number[] = [];
    for (const s of bad) {
      if (allow.has(s)) continue;
      const wants = [(await dump(s))[0], ...(earlier.get(s) ?? [])];
      if (!(await explained(d, s, hashes.get(s) as number, known, wants, stub))) unknown.push(s);
    }
    refuseForeign(unknown, opts.putBack ?? 0, "factory-rom");
    const order = [...bad.filter((x) => x !== TOC_SECTOR), ...bad.filter((x) => x === TOC_SECTOR)];
    for (const [i, s] of order.entries()) {
      await opts.progress?.({ kind: "sector", k: i + 1, of: order.length, sector: s });
      await rmwSector(d, s, (await dump(s))[0], await base(d, s, known, stub), so);
    }
  }
  if (stub === V1) await d.selectBank(0);
  return bad;
}
