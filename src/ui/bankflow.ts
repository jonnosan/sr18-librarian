/**
 * The logic behind step 4 and Restore that is not drawing: a pad's file and what it is, the builds kept in the
 * browser (so an install can be run again after a reload, and so a later install or a factory restore knows an
 * earlier build's sectors by hash: the CLI's `--was`), and the check of the unit before any write.
 */
import { PLAYING } from "../write/panel";
import { readWav, type WavInfo } from "../formats/wavread";
import { tarParts, untar } from "../rom/tar";
import type { DumpStore } from "../rom/dumpstore";
import type { Reader } from "../rom/soundrom";
import type { BankBuild } from "../plan/bank";
import { hash16 } from "../write/hash";
import { buildSha, type JournalState } from "../write/journal";
import { planInstall, uploadSet, type UploadSet } from "../write/install";
import { SECTOR, TOC_SECTOR, loadWriter, norHash, running, type Stub } from "../write/stub";
import type { SR18 } from "../core/monitor";
import { demoRom } from "./connection";

export const RATE = 22050;

/** One pad's file as the user gave it, and (when converted) what the page made of it. */
export interface PadEntry {
  name: string;
  /** The bytes the bank is built from: the file as given, or its conversion. */
  bytes: Uint8Array;
  /** The file as given (kept so a conversion can be undone). */
  original: Uint8Array;
  /** The WAV's format, or null when it is not a WAV the builder takes as it is. */
  info: WavInfo | null;
  /** Why it can't go in as it is ("not a 16-bit PCM WAV: ..."), or null. */
  problem: string | null;
  /** Converted in this browser with WebAudio (not parity-checked). */
  converted: boolean;
  /** Not audio at all (a text file, say): no conversion is offered. */
  unreadable?: boolean;
}

export function padEntry(name: string, bytes: Uint8Array, original = bytes, converted = false): PadEntry {
  let info: WavInfo | null = null;
  let problem: string | null = null;
  let unreadable = false;
  try {
    info = readWav(bytes);
    if (info.sampwidth !== 2) problem = `${8 * info.sampwidth}-bit: the SR-18 takes 16-bit samples`;
    else if (!info.frames) problem = "it holds no sound";
    else if (info.channels !== 1)
      problem = "stereo: written as it is, it played at half pitch with its channels mixed on a unit; convert it to mono";
  } catch {
    if (looksLikeAudio(original)) problem = "not a 16-bit WAV: it needs converting";
    else {
      problem = "not audio this page can read";
      unreadable = true;
    }
  }
  return { name, bytes, original, info: problem ? null : info, problem, converted, unreadable };
}

/** Whether a file starts like a sound file a browser may decode (WAV, AIFF, MP3, FLAC, Ogg, MP4/M4A). */
export function looksLikeAudio(b: Uint8Array): boolean {
  const ascii = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length < 12) return false;
  const head = ascii(0, 4);
  if (head === "RIFF" || head === "FORM" || head === "fLaC" || head === "OggS" || ascii(0, 3) === "ID3") return true;
  if (ascii(4, 4) === "ftyp") return true;
  return b[0] === 0xff && ((b[1] as number) & 0xe0) === 0xe0; // an MPEG audio frame
}

/** Step 4's pads: 1-12 are the DRUM bank, 13-24 the PERC bank, on the same twelve physical pads. */
export function padBank(pad: number): { bank: "DRUM" | "PERC"; n: number } {
  return { bank: pad <= 12 ? "DRUM" : "PERC", n: ((pad - 1) % 12) + 1 };
}

/** A rate other than 22050 Hz (mono): it goes in as it is and plays at its own pitch (11025 Hz tried on a unit,
 * 24 Dec 2026); converting is offered, not needed. Stereo is a `problem` above. */
export function otherRate(e: PadEntry): boolean {
  return !!e.info && e.info.rate !== RATE;
}

export function kb(n: number): string {
  return `${Math.round(n / 1024)} KB`;
}

export function secs(e: PadEntry): string {
  return e.info && e.info.rate ? `${(e.info.frames / e.info.rate).toFixed(2)} s` : "";
}

/** The Drum Set's name as the builder will store it: upper case, up to 8 ASCII characters. */
export function setName(raw: string): string {
  return raw.toUpperCase().replace(/[^\x20-\x7e]/g, "").slice(0, 8);
}

export const kitLabel = (kit: number): string => `U${String(kit).padStart(2, "0")}`;

// -- builds kept in the browser -------------------------------------------------------------------------------

const BUILD_PREFIX = "bank-build-";
const UPLOAD_FILES = /^(slots\.tsv|keymaps_nor\.tsv|restore\.syx|bank\.json|bank\.txt|\d\d_.*\.wav)$/i;

export interface SavedBuild {
  /** buildSha of its sectors: what the journal calls the build. */
  sha: string;
  file: string;
  up: UploadSet;
  files: Map<string, Uint8Array>;
  /** Its install plan's sectors: [base, target image]. */
  sectors: [number, Uint8Array][];
}

export const buildFile = (sha: string): string => `${BUILD_PREFIX}${sha.slice(0, 16)}.tar`;

/** The install plan's sectors and the journal's name for this build, from the dump. */
export async function buildId(read: Reader, files: Map<string, Uint8Array>, label = "bank"): Promise<string> {
  return buildSha((await planInstall(read, uploadSet(label, files))).sectors);
}

/** Keep a build's files in the unit's folder (one small .tar), so it can be run again or recognised later. */
export async function saveBuild(store: DumpStore, sha: string, b: BankBuild | Map<string, Uint8Array>): Promise<string> {
  const files = b instanceof Map ? b : b.files;
  const name = buildFile(sha);
  if ((await store.size(name)) !== null) return name;
  const parts = tarParts([...files].filter(([n]) => UPLOAD_FILES.test(n)).map(([n, data]) => ({ name: n, data })), 0);
  const all = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  await store.put(name, all);
  return name;
}

/** Every build kept in this folder. A file that does not read as a build is left out. */
export async function savedBuilds(store: DumpStore, read: Reader): Promise<SavedBuild[]> {
  const out: SavedBuild[] = [];
  if (!(await store.exists())) return out;
  for (const file of (await store.list()).filter((n) => n.startsWith(BUILD_PREFIX) && n.endsWith(".tar"))) {
    try {
      const files = untar(await store.read(file));
      const up = uploadSet(file.slice(0, -4), files);
      const { sectors } = await planInstall(read, up);
      out.push({ sha: await buildSha(sectors), file, up, files, sectors });
    } catch {
      // not one of ours, or not for this dump: not offered
    }
  }
  return out;
}

/** Is this backup the Demo unit's (made-up sounds)? It is never written into a real unit. */
export async function isDemoBackup(read: Reader): Promise<boolean> {
  const toc = demoRom().subarray(TOC_SECTOR, TOC_SECTOR + SECTOR);
  return (await read(TOC_SECTOR, SECTOR)).every((b, i) => b === toc[i]);
}

export const DEMO_BACKUP_REFUSED =
  "Nothing written: this is the Demo unit's backup (made-up sounds), not a real SR-18's. Choose your unit's own backup in Backup & restore.";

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
  unit: SR18,
  read: Reader,
  stub: Stub,
  targets: { mine?: Uint8Array[]; earlier?: Uint8Array[]; journal?: JournalState | null } = {},
): Promise<UnitReady> {
  const ping = await unit.pingState();
  if (ping.state !== "ok") {
    return {
      ok: false, monitor: false, running: null, toc: null,
      note: ping.state === "silent"
        ? "The unit does not answer: it needs V2.07 (Firmware), and the cables both ways (Check unit)."
        : "The unit answered with an error: switch it off and on, then check again.",
    };
  }
  if (await running(unit)) {
    return { ok: false, monitor: true, running: true, toc: null, note: `${PLAYING}, then check again.` };
  }
  await loadWriter(unit, stub);
  const h = await norHash(unit, TOC_SECTOR, SECTOR, stub);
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
