/**
 * The ROM backup: 32 MB of the unit's built-in sounds into this browser, about 8 hours on a real unit, and the only way
 * back after a write. `dumpRom` (rom/dumprom.ts) reads it, checks every 128 KB against the unit's own hash, and goes on
 * from where it stopped; here is what surrounds it, as it was tried on a unit: a ping, the refusal of a unit that
 * plays (checked again before each bank and after each sector), and the pace of the Demo unit.
 */
import { NoAnswer, Refused } from "jtx-panel-kit/core/session";
import { sleep } from "jtx-panel-kit/core/timer";
import { BANK_BYTES, type DumpStatus, NUM_BANKS, SUMS, dumpStatus } from "../rom/dumpstore";
import { DumpError, DumpPaused, type DumpProgress, dumpRom } from "../rom/dumprom";
import { letGoOf, persistStorage, withFiles } from "../rom/files";
import { sumsText } from "../rom/sums";
import { type ImportResult, type PickedFile, importDump } from "../rom/transfer";
import { UnitPlaying, refuseIfPlaying } from "../write/panel";
import { running } from "../write/stub";
import { errorText } from "../unit";
import { buildOf } from "../core/builds";
import { type Place, breathe, storeOf } from "./job";

export const TOTAL = NUM_BANKS * BANK_BYTES;
/** Bytes a second, as measured through the page on a unit (24 Dec 2026). */
export const UNIT_RATE = 1.12 * 1024;
/** The Demo unit is paced at this many times a real unit's rate: 32 MB in about a minute, slow enough to pause. */
export const DEMO_SPEEDUP = 400;

export interface BackupProgress {
  /** the banks, as they fill */
  status: DumpStatus;
  /** the bank being read, or -1 */
  bank: number;
  /** bytes read in this run, and how long it took (ms) */
  got: number;
  ms: number;
  /** sectors the unit's own hash agreed with, and sectors read again */
  checked: number;
  rereads: number;
}
export type BackupEnd =
  | { end: "done"; banks: number }
  | { end: "paused" }
  /** `playing`: the unit was playing, so nothing read since the last check counts */
  | { end: "stopped"; why: string; playing?: boolean };

export const BUSY_FILES = "Another tab of this page is using the unit or its backup. Close it, or finish there.";

/** Seconds left for what isn't in yet: at the rate of this run once it is known. */
export function secondsLeft(p: BackupProgress | null, stored: number, demo: boolean): number {
  const rate = p && p.ms > 2000 ? (p.got * 1000) / p.ms : demo ? UNIT_RATE * DEMO_SPEEDUP : UNIT_RATE;
  return (TOTAL - stored) / rate;
}

/** Make the backup, or go on with one that was begun. */
export async function backUp(p: Place, o: { progress(b: BackupProgress): void; stop: AbortSignal; banks?: Iterable<number> }): Promise<BackupEnd> {
  const store = storeOf(p);
  const run = () =>
    p.unit.job("the sound ROM is being backed up", async (d): Promise<BackupEnd> => {
      const ping = await d.pingState();
      if (!buildOf(ping)) return { end: "stopped", why: "The unit does not answer as V2.07, which the backup needs." };
      // A playing unit re-latches the flash bank under the reads, and under the unit's own hash of them (so a sector
      // read and hashed while it plays can match and still be the wrong bank): checked here, before each bank, and
      // after each sector's hash. A stop leaves the sector in the .part; going on checks it on the unit again.
      await refuseIfPlaying(d);
      await persistStorage();
      const s = await dumpStatus(store), t = { checked: 0, rereads: 0 };
      let painted = 0;
      const progress = async (q: DumpProgress) => {
        const e = q.event;
        const row = "bank" in e ? s.banks[e.bank] : undefined;
        if (row && e.kind === "piece") {
          row.state = "part";
          s.bytes += Math.max(0, e.at - row.bytes);
          row.bytes = Math.max(row.bytes, e.at);
        } else if (row && e.kind === "bank-done") {
          row.state = "done";
          s.bytes += BANK_BYTES - row.bytes;
          row.bytes = BANK_BYTES;
          s.done++;
        }
        if (e.kind === "reread" || e.kind === "checked") await refuseIfPlaying(d);
        if (e.kind === "reread") t.rereads++;
        if (e.kind === "checked") t.checked++;
        const now = performance.now();
        if (e.kind !== "piece" || now - painted > 100) {
          painted = now;
          o.progress({ status: { ...s, banks: s.banks.map((b) => ({ ...b })) }, bank: "bank" in e ? e.bank : -1, got: q.got, ms: q.elapsedMs, ...t });
        }
        if (p.demo) {
          const due = (q.got / (UNIT_RATE * DEMO_SPEEDUP)) * 1000 - q.elapsedMs;
          if (due > 4) await sleep(due);
          else await breathe();
        }
      };
      try {
        await dumpRom(d, store, { progress, shouldStop: () => o.stop.aborted, beforeBank: () => refuseIfPlaying(d), ...(o.banks ? { banks: o.banks } : {}) });
        return { end: "done", banks: (await dumpStatus(store)).done };
      } catch (e) {
        // A sector whose hash kept differing: most likely the unit started playing meanwhile.
        if (e instanceof DumpError && (await running(d).catch(() => false))) throw new UnitPlaying();
        throw e;
      }
    });
  try {
    // a real unit's tab has the files already, with the unit
    const end = p.demo ? await withFiles(run) : await run();
    return end === "busy" ? { end: "stopped", why: BUSY_FILES } : end;
  } catch (e) {
    if (e instanceof DumpPaused) return { end: "paused" };
    if (e instanceof UnitPlaying) return { end: "stopped", why: "The unit is playing.", playing: true };
    if (e instanceof Refused) return { end: "stopped", why: `Not started: ${e.why}.` };
    if (e instanceof NoAnswer) return { end: "stopped", why: `${errorText(e)} What was read is kept: start again to carry on from there.` };
    return { end: "stopped", why: `${e instanceof DumpError ? e.message : `The backup stopped: ${errorText(e)}`} Start again to carry on from there.` };
  } finally {
    await letGoOf(store);
  }
}

/** Run `fn`, which writes the backup's files, with other tabs kept out. `held`: this tab has the unit, and with it the files. */
async function filing<T>(p: Pick<Place, "stores" | "label">, held: boolean, fn: () => Promise<T>): Promise<T | "busy"> {
  try {
    return held ? await fn() : await withFiles(fn);
  } finally {
    await letGoOf(p.stores.open(p.label));
  }
}

/** Take a backup made elsewhere in place of this browser's, once all of it is checked. */
export async function importBackup(p: Pick<Place, "stores" | "label">, held: boolean, files: PickedFile[], progress?: (done: number, total: number) => void): Promise<ImportResult> {
  const r = await filing(p, held, () => importDump(files, p.stores.open(p.label), progress));
  if (r === "busy") return { ok: false, why: BUSY_FILES };
  await persistStorage();
  return r.ok ? r : { ...r, why: r.why.replace(/ Carry on in Backup & restore: it resumes where it stopped\./, " Choose a folder with all 32 banks, or make the backup here.") };
}
/** All 32 banks are in but SHA256SUMS is not (the tab closed between the last bank and the sums): write it. */
export async function writeSums(p: Pick<Place, "stores" | "label">, held: boolean): Promise<true | "busy"> {
  const store = p.stores.open(p.label);
  return filing(p, held, async () => (await store.put(SUMS, new TextEncoder().encode(await sumsText(store))), true as const));
}
/** Delete a backup from this browser. The page asks first. */
export async function removeBackup(p: Pick<Place, "stores" | "label">, held: boolean): Promise<true | "busy"> {
  return filing(p, held, async () => (await p.stores.removeLabel(p.label), true as const));
}
