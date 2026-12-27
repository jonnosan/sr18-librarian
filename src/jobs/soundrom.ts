/**
 * Writing the sound ROM: a Drum Set of the owner's samples (`writeDrumSet`), and the factory sounds put back from the
 * backup (`compare`, `putBack`). Every write is journalled beside the backup before its first erase, so one that stopped
 * is run again from where it was. In the order that was tried on a unit:
 *
 *  1. the backup passes its checks (all 32 banks, their sums), and isn't the Demo unit's;
 *  2. the unit answers as V2.07 and is stopped, and its sound directory is one this browser knows;
 *  3. every sector is hashed on the unit first: one that nothing explains refuses the whole write (the backup may be
 *     another unit's);
 *  4. each sector is erased, written and hashed; the unit must stay stopped;
 *  5. for a Drum Set, the user memory last.
 */
import type { SR18 } from "../core/monitor";
import type { Reader } from "../rom/soundrom";
import { SOUNDROM_V106D } from "../rom/factory";
import { DumpReader } from "../rom/dumpstore";
import { letGoOf, persistStorage } from "../rom/files";
import { type Safety, safetyCopy, safetyText } from "../rom/sums";
import { ForeignDump, type InstallEvent, factoryRom, install, planInstall, uploadSet } from "../write/install";
import { InstallJournal, type JournalState, buildSha } from "../write/journal";
import { hash16 } from "../write/hash";
import { PLAYING } from "../write/panel";
import { restore } from "../write/restore";
import { WriteStopped } from "../write/sector";
import { DEFAULT_STUB, SECTOR, SOUNDROM_LO, type Stub, TOC_SECTOR, WriteError, loadWriter, norHash, running } from "../write/stub";
import { MIN_PER_SECTOR } from "../plan/slots";
import { errorText } from "../unit";
import { DEMO_BACKUP_REFUSED, isDemoBackup, saveBuild, savedBuilds } from "./builds";
import { NotDone, type Place, breathe, duration, notReady, plainEnd, storeOf } from "./job";
import { markSoundsChanged } from "./marks";
import { demoFactorySet } from "./stock";

export const FACTORY_JOURNAL = "factory-journal.json";
const PLAYING_MID_WRITE = "the unit started playing. Press STOP on it, then run it again (the sector before this one was verified; the next was not started).";
const PLAYING_MID_PUT_BACK = "the unit started playing. Press STOP on it, then put them back again (the sector before this one was verified; the next was not started).";

// -- the unit, before a write ---------------------------------------------------------------------------------

export type TocMatch = "factory" | "this build" | "an earlier build" | "part-written" | "differs";

export interface UnitReady {
  ok: boolean;
  monitor: boolean;
  running: boolean | null;
  toc: TocMatch | null;
  note: string;
}

/**
 * Before a write: the V2.07 monitor answers, the unit is stopped, and its sound directory (the first sound-ROM
 * sector, hashed on the unit) is the backup's, this build's, an earlier build's, or a sector the journal names as
 * part-written. Anything else means the backup is not this unit's (or another tool changed the ROM).
 */
export async function checkUnit(
  d: SR18,
  read: Reader,
  stub: Stub,
  targets: { mine?: Uint8Array[]; earlier?: Uint8Array[]; journal?: JournalState | null } = {},
): Promise<UnitReady> {
  const ping = await d.pingState();
  if (ping.state !== "ok") {
    return {
      ok: false, monitor: false, running: null, toc: null,
      note: ping.state === "silent"
        ? "The unit does not answer: it needs V2.07 (Firmware), and the cables both ways (Check unit)."
        : "The unit answered with an error: switch it off and on, then check again.",
    };
  }
  if (await running(d)) {
    return { ok: false, monitor: true, running: true, toc: null, note: `${PLAYING}, then check again.` };
  }
  await loadWriter(d, stub);
  const h = await norHash(d, TOC_SECTOR, SECTOR, stub);
  const toc: TocMatch =
    h === hash16(await read(TOC_SECTOR, SECTOR))
      ? "factory"
      : (targets.mine ?? []).some((t) => hash16(t) === h)
        ? "this build"
        : (targets.earlier ?? []).some((t) => hash16(t) === h)
          ? "an earlier build"
          : (targets.journal?.sectors ?? []).some((x) => x.sector === TOC_SECTOR && x.state === "erasing")
            ? "part-written"
            : "differs";
  return {
    ok: toc !== "differs",
    monitor: true,
    running: false,
    toc,
    note:
      toc === "differs"
        ? "The unit's sound directory is not the backup's, nor any build's this browser knows: the backup in this browser is most likely another unit's. Nothing is written with it."
        : toc === "factory"
          ? "Its sound directory matches the backup."
          : toc === "part-written"
            ? "Its sound directory was being written when a run stopped: running it again puts that right."
            : `Its sound directory is ${toc}'s, written from this browser.`,
  };
}

// ---- a Drum Set
/** What a write takes: a build's files, and which user Drum Set they make. */
export interface DrumSetJob {
  label: string;
  files: Map<string, Uint8Array>;
}
export type WriteStep =
  | { step: "preparing"; what: string }
  | { step: "scan"; n: number; of: number }
  | { step: "sectors"; k: number; of: number; sector: number; verified: number | null; eta: string }
  | { step: "user"; done: number; total: number };
export type WriteEnd =
  | { end: "done"; written: number }
  /** nothing was written. `sectors`: those that nothing explains */
  | { end: "refused"; why: string; sectors?: number[]; stock?: number[] }
  /** `part`: sectors that may be part-written. Run it again, or rebuild them through Recovery */
  | { end: "stopped" | "failed"; why: string; part: number[] };

/** A sector's time runs from the end of the one before, so it counts the read-back of what is there now (about 2 min
 *  over MIDI when it is not a known build), which comes before the erase. */
class SectorTimes {
  readonly done: number[] = [];
  verified: number | null = null;
  private t0 = performance.now();
  constructor(private readonly demo: boolean) {}
  begin() {
    this.t0 = performance.now();
  }
  written(sector: number) {
    this.verified = sector;
    this.done.push((performance.now() - this.t0) / 1000);
    this.begin();
  }
  eta(left: number): string {
    if (left <= 0) return "";
    if (this.done.length) return `about ${duration((this.done.reduce((a, b) => a + b, 0) / this.done.length) * left)} left`;
    return this.demo ? "" : `about ${left * MIN_PER_SECTOR[0]}–${left * MIN_PER_SECTOR[1]} min left`;
  }
}
/** What both writes do with `install`'s and `factoryRom`'s events. */
function following(d: SR18, times: SectorTimes, tell: (s: WriteStep) => void, playing: string) {
  let at: Extract<WriteStep, { step: "sectors" }> | null = null;
  return async (e: InstallEvent) => {
    if (e.kind === "scan") {
      times.begin();
      const n = (e.sector - SOUNDROM_LO) / SECTOR + 1;
      if (n % 4 === 0 || n === e.of) tell({ step: "scan", n, of: e.of });
    } else if (e.kind === "sector") {
      if (await running(d)) throw new WriteError(playing);
      tell((at = { step: "sectors", k: e.k, of: e.of, sector: e.sector, verified: times.verified, eta: times.eta(e.of - e.k + 1) }));
    } else if (at) tell((at = { ...at, verified: times.verified, eta: times.eta(at.of - at.k + 1) }));
    await breathe();
  };
}
/** The backup, checked again right now, as every write needs it. */
async function backupReader(p: Place): Promise<DumpReader> {
  const store = storeOf(p), gate = await safetyCopy(store);
  if (!gate.ok) throw new NotDone(`Nothing written: ${safetyText(gate)}`);
  const r = await DumpReader.open(store);
  if (!p.demo && (await isDemoBackup(r.read))) throw new NotDone(DEMO_BACKUP_REFUSED);
  return r;
}
const tocOf = (sectors: [number, Uint8Array][]) => sectors.filter(([s]) => s === TOC_SECTOR).map(([, img]) => img);

/** A write that stopped part-way, as its journal has it, or null: over, or never begun. `journal`: which. */
export async function unfinished(p: Pick<Place, "stores" | "label">, which: "drumset" | "factory" = "drumset"): Promise<{ journal: JournalState; part: number[] } | null> {
  const j = new InstallJournal(p.stores.open(p.label), which === "factory" ? FACTORY_JOURNAL : undefined);
  const st = await j.load().catch(() => null);
  if (!st || (st.finished && (which === "factory" || st.restored))) return null;
  return { journal: st, part: j.partWritten() };
}

/** The unit, looked at before a Drum Set is written: nothing is written here. */
export async function lookAtUnit(p: Place, job: DrumSetJob, stub: Stub = DEFAULT_STUB): Promise<UnitReady> {
  const no = (note: string): UnitReady => ({ ok: false, monitor: false, running: null, toc: null, note });
  const store = storeOf(p);
  try {
    const r = await DumpReader.open(store);
    if (!p.demo && (await isDemoBackup(r.read))) return no(DEMO_BACKUP_REFUSED);
    const mine = tocOf((await planInstall(r.read, uploadSet(job.label, job.files))).sectors);
    const earlier = (await savedBuilds(store, r.read)).flatMap((b) => tocOf(b.sectors));
    const journal = (await unfinished(p))?.journal ?? null;
    return await p.unit.job("the unit is being looked at", (d) => checkUnit(d, r.read, stub, { mine, earlier, journal }));
  } catch (e) {
    return no(plainEnd(e) ?? `The check stopped: ${errorText(e)}`);
  } finally {
    await letGoOf(store);
  }
}

/** The owner has saved or skipped the user memory, unplugged every other MIDI source and typed ERASE: the page's own gate. */
export async function writeDrumSet(p: Place, job: DrumSetJob, o: { tell(s: WriteStep): void; stop: AbortSignal; stub?: Stub }): Promise<WriteEnd> {
  const store = storeOf(p), stub = o.stub ?? DEFAULT_STUB, times = new SectorTimes(p.demo);
  let journal: InstallJournal | null = null;
  try {
    return await p.unit.job("a Drum Set is being written", async (d): Promise<WriteEnd> => {
      void persistStorage();
      o.tell({ step: "preparing", what: "Checking the ROM backup…" });
      const r = await backupReader(p);
      const up = uploadSet(job.label, job.files);
      const { sectors } = await planInstall(r.read, up);
      const sha = await buildSha(sectors);
      const saved = await savedBuilds(store, r.read);
      o.tell({ step: "preparing", what: "Checking the unit…" });
      const unit = await checkUnit(d, r.read, stub, { mine: tocOf(sectors), earlier: saved.flatMap((b) => tocOf(b.sectors)), journal: (await unfinished(p))?.journal ?? null });
      if (!unit.ok) throw new NotDone(`Nothing written: ${unit.note}`);
      await saveBuild(store, sha, job.files);
      const j = (journal = new InstallJournal(store));
      const old = await j.load();
      const romDone = !!old && old.build === sha && !!old.finished && !old.restored;
      if (!romDone) {
        await j.begin(sectors, stub.version);
        const fj = new InstallJournal(store, FACTORY_JOURNAL);
        const factoryPart = (await fj.load().catch(() => null))?.finished ? [] : fj.partWritten();
        // From the first erase the sound ROM is no longer factory: going back to stock waits for a check that says so.
        markSoundsChanged(p);
        await install(d, r.read, up, {
          stub,
          was: saved.filter((b) => b.sha !== sha).map((b) => b.up),
          // Sectors this journal saw erased and never verified (a stop, a power cut, a failed verify): the run reads
          // them back and finishes them, whatever a piece holds.
          allow: [...new Set([...j.partWritten(), ...factoryPart])],
          journal: async (n) => {
            await j.note(n);
            if (n.state === "written") times.written(n.sector);
          },
          shouldStop: () => o.stop.aborted,
          progress: following(d, times, o.tell, PLAYING_MID_WRITE),
        });
        await j.finish();
      }
      o.tell({ step: "user", done: 0, total: 1 });
      if (await running(d)) throw new WriteError(PLAYING_MID_WRITE);
      await restore(d, job.files.get("restore.syx") as Uint8Array, {
        progress: async (done, total) => {
          o.tell({ step: "user", done, total });
          await breathe();
        },
      });
      await j.markRestored();
      return { end: "done", written: times.done.length };
    });
  } catch (e) {
    return ended(e, journal, (n) =>
      `Nothing written: ${n} sound-ROM sector(s) on the unit differ from the backup in this browser and from every build it knows. The backup may be another unit's (writing would put its bytes into this one), or another tool changed the ROM.`);
  } finally {
    await letGoOf(store);
  }
}
function ended(e: unknown, journal: InstallJournal | null, foreign: (n: number) => string): WriteEnd {
  if (e instanceof ForeignDump) return { end: "refused", why: foreign(e.sectors.length), sectors: e.sectors };
  const why = plainEnd(e), part = journal?.partWritten() ?? [];
  if (e instanceof WriteStopped) return { end: "stopped", why: "Stopped.", part };
  if (!journal && why) return { end: "refused", why };
  return { end: "failed", why: why ?? errorText(e), part };
}

// ---- the factory sounds
/**
 * Whether the page offers to put sectors back that the guard refused (jtx-remote's `--put-back N`, 23 Dec 2026). Only
 * when every refused sector is one of the report's, the backup's bytes for every one of them are the factory sector
 * itself (`stock`: checked against the factory table the page carries), and fewer than half of the sound ROM differs.
 * So "putting back" can only ever write stock bytes, never another unit's bank: the use is a bank written some other
 * way (jtx-remote, another browser) over a unit whose backup is factory.
 */
export function offerPutBackAnyway(bad: readonly number[], refused: readonly number[], stock: readonly number[], total = 252): boolean {
  const inReport = new Set(bad);
  const isStock = new Set(stock);
  return refused.length > 0 && refused.every((s) => inReport.has(s) && isStock.has(s)) && 2 * bad.length < total;
}
/** What the owner types to put refused sectors back anyway. */
export const putBackWord = (n: number) => `PUT BACK ${n}`;

/** Of `sectors`, those whose bytes in the backup are the factory sector (SOUNDROM V1.06d; the Demo unit's own set). */
export async function stockInBackup(read: Reader, sectors: readonly number[], demo: boolean): Promise<number[]> {
  const table = demo ? demoFactorySet() : SOUNDROM_V106D;
  const out: number[] = [];
  for (const s of sectors) {
    const i = (s - SOUNDROM_LO) / SECTOR;
    if (!Number.isInteger(i) || i < 0 || i >= table.hashes.length) continue;
    if (hash16(await read(s, SECTOR)) === table.hashes[i]) out.push(s);
  }
  return out;
}

export type CompareEnd = { end: "report"; bad: number[] } | Extract<WriteEnd, { end: "refused" | "failed" }>;
type PutBackOptions = { tell(s: WriteStep): void; stop: AbortSignal; stub?: Stub };
/** Which sectors of the unit's sound ROM differ from the backup. Nothing is written. */
export const compare = (p: Place, o: PutBackOptions): Promise<CompareEnd> => factory(p, null, [], o) as Promise<CompareEnd>;
/** Put the sectors of a report back from the backup. `anyway`: refused ones that the owner has confirmed (`offerPutBackAnyway`). */
export const putBack = (p: Place, bad: readonly number[], o: PutBackOptions, anyway: readonly number[] = []): Promise<WriteEnd> => factory(p, bad, anyway, o) as Promise<WriteEnd>;

async function factory(p: Place, report: readonly number[] | null, anyway: readonly number[], o: PutBackOptions): Promise<WriteEnd | CompareEnd> {
  const store = storeOf(p), stub = o.stub ?? DEFAULT_STUB, times = new SectorTimes(p.demo), go = report !== null;
  let journal: InstallJournal | null = null, read: Reader | null = null;
  try {
    return await p.unit.job(go ? "the factory sounds are being put back" : "the sound ROM is being compared with the backup", async (d) => {
      const r = await backupReader(p);
      read = r.read;
      // The override writes only stock bytes: each allowed sector is checked again in the backup as it is now.
      if (anyway.length && (await stockInBackup(r.read, anyway, p.demo)).length !== anyway.length)
        throw new NotDone("Nothing written: the backup's bytes for those sectors are not the factory ones (has the backup changed?). Compare again.");
      const why = await notReady(d);
      if (why) throw new NotDone(`Nothing written: ${why}`);
      o.tell({ step: "scan", n: 0, of: 252 });
      const was = (await savedBuilds(store, r.read)).map((b) => b.up);
      if (report) {
        // The journal names the sectors to put back and the backup's bytes for each, before the first erase.
        await loadWriter(d, stub);
        const images = await Promise.all(report.map(async (s) => [s, await r.read(s, SECTOR)] as [number, Uint8Array]));
        journal = new InstallJournal(store, FACTORY_JOURNAL);
        await journal.begin(images, stub.version);
      }
      const j = journal as InstallJournal | null;
      // Sectors a journal of this unit (this put-back's, or a Drum Set's) saw erased and never verified: finished
      // from the backup whatever a piece holds, instead of being taken for another unit's.
      const drumset = new InstallJournal(store);
      await drumset.load().catch(() => null);
      const allow = [...new Set([...(j?.partWritten() ?? []), ...(drumset.state?.finished ? [] : drumset.partWritten()), ...anyway])];
      if (go) markSoundsChanged(p);
      const bad = await factoryRom(d, r.read, {
        go, stub, was, allow,
        ...(j ? { journal: async (n) => (await j.note(n), void (n.state === "written" && times.written(n.sector))) } : {}),
        shouldStop: () => o.stop.aborted,
        progress: following(d, times, o.tell, PLAYING_MID_PUT_BACK),
      });
      if (!go) return { end: "report", bad };
      await j?.finish();
      return { end: "done", written: bad.length };
    });
  } catch (e) {
    const end = ended(e, journal, (n) =>
      `Nothing written: ${n} sector(s) differ from the backup and from every build this browser knows. The backup may be another unit's; putting them "back" from it would write its bytes into this unit.`);
    if (end.end === "refused" && end.sectors && read) end.stock = await stockInBackup(read, end.sectors, p.demo).catch(() => []);
    return end;
  } finally {
    await letGoOf(store);
  }
}
/** The backup's state, for whatever needs it whole. */
export const backupSafety = (p: Pick<Place, "stores" | "label">): Promise<Safety> =>
  safetyCopy(p.stores.open(p.label)).catch((e) => ({ ok: false, reason: "checksums", note: errorText(e) }) as Safety);
