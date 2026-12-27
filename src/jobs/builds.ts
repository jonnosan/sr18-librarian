/**
 * The Drum Sets written from this browser, kept beside the ROM backup: so that a write can be run again after a reload,
 * and so that a later write or a restore of the factory sounds knows an earlier one's sectors by hash (the CLI's
 * `--was`).
 */
import { demoRom } from "../demo";
import type { BankBuild } from "../plan/bank";
import type { DumpStore } from "../rom/dumpstore";
import type { Reader } from "../rom/soundrom";
import { tarParts, untar } from "../rom/tar";
import { type UploadSet, planInstall, uploadSet } from "../write/install";
import { buildSha } from "../write/journal";
import { SECTOR, TOC_SECTOR } from "../write/stub";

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
