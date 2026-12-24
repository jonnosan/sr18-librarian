/**
 * A ROM backup in and out of the browser.
 *
 * - Import: a folder `jtx-remote sr18 dump-rom` made (bank_00.bin … bank_31.bin and SHA256SUMS), picked with
 *   showDirectoryPicker or <input webkitdirectory>. It is checked as a safety copy (SHA256SUMS passes and covers all
 *   32 banks, each 1 MB) before a byte goes into the browser's store, which it then replaces.
 * - Import from a .tar: the layout the page exports (one folder holding the bank files and SHA256SUMS), which is
 *   also the one-folder tar most people will have of a dump. The archive's files go through the same check.
 * - Export: into a folder the user picks (showDirectoryPicker), or as one .tar download.
 */
import { BANK_BYTES, MemoryStore, NUM_BANKS, SUMS, binName, isBankBin, isBankPart, type DumpStore } from "./dumpstore";
import { safetyCopy, safetyText, type Safety } from "./sums";
import { readTar, tarParts } from "./tar";

export interface PickedFile {
  name: string;
  /** The path inside the picked folder, when the picker gives one ("dump/bank_00.bin"). */
  path?: string;
  bytes(): Promise<Uint8Array>;
}

export type ImportResult = { ok: true; note: string } | { ok: false; why: string; safety?: Safety };

const WANTED = new Set([SUMS, ...Array.from({ length: NUM_BANKS }, (_, b) => binName(b))]);

/** Check a picked dump folder, then copy it into `dest` (replacing what is there). */
export async function importDump(
  picked: PickedFile[],
  dest: DumpStore,
  progress?: (done: number, total: number) => void,
): Promise<ImportResult> {
  // Only the folder's own files: with <input webkitdirectory>, sub-folders come along too.
  const depth = (f: PickedFile) => (f.path ?? f.name).split("/").length;
  const top = Math.min(...picked.filter((f) => WANTED.has(f.name)).map(depth));
  const files = picked.filter((f) => WANTED.has(f.name) && depth(f) === top);
  if (!files.length) return { ok: false, why: "No bank_NN.bin files or SHA256SUMS in that folder." };
  if (new Set(files.map((f) => f.name)).size !== files.length) {
    return { ok: false, why: "That folder holds two files of the same name; pick the dump folder itself." };
  }
  const mem = new MemoryStore("import");
  let k = 0;
  for (const f of files) {
    await mem.put(f.name, await f.bytes());
    progress?.(++k, files.length * 2);
  }
  const safety = await safetyCopy(mem);
  if (!safety.ok) return { ok: false, why: safetyText(safety).replace("in this browser yet", "in that folder"), safety };
  for (let b = 0; b < NUM_BANKS; b++) {
    const n = (await mem.size(binName(b))) ?? 0;
    if (n !== BANK_BYTES) return { ok: false, why: `${binName(b)} is ${n} bytes, not 1 MB: not an SR-18 sound-ROM dump.` };
  }
  for (const name of await dest.list()) if (isBankBin(name) || isBankPart(name) || name === SUMS) await dest.remove(name);
  for (const name of await mem.list()) {
    await dest.put(name, await mem.read(name));
    progress?.(++k, files.length * 2);
  }
  return { ok: true, note: safety.note };
}

/** The files to export: the bank files and SHA256SUMS, sorted. */
async function exportNames(store: DumpStore): Promise<string[]> {
  return (await store.list()).filter((n) => isBankBin(n) || isBankPart(n) || n === SUMS);
}

/** A folder name for the export: the unit label, made safe. */
export function folderName(label: string): string {
  // At most 60 characters, so "<folder>/bank_00.bin" fits a tar header's 100-byte name.
  return ("sr18-rom-" + label.replace(/[^A-Za-z0-9._-]+/g, "-")).slice(0, 60).replace(/-+$/, "");
}

/** The backup as a .tar: one folder holding the files, the layout jtx-remote reads. */
export async function dumpTar(store: DumpStore, mtime?: number): Promise<Uint8Array[]> {
  const dir = folderName(store.label);
  const files = [];
  for (const name of await exportNames(store)) files.push({ name: `${dir}/${name}`, data: await store.read(name) });
  return tarParts(files, mtime);
}

/** Write the backup into a sub-folder of a folder the user picked. Returns the sub-folder's name. */
export async function exportToDirectory(store: DumpStore, parent: FileSystemDirectoryHandle): Promise<string> {
  const dir = await parent.getDirectoryHandle(folderName(store.label), { create: true });
  for (const name of await exportNames(store)) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write((await store.read(name)) as BufferSource);
    await w.close();
  }
  return dir.name;
}

/** Files from <input type=file webkitdirectory>. */
export function fromFileList(list: FileList | File[]): PickedFile[] {
  return Array.from(list).map((f) => ({
    name: f.name,
    path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    bytes: async () => new Uint8Array(await f.arrayBuffer()),
  }));
}

/** Files from showDirectoryPicker (the folder's own files only). */
export async function fromDirectory(dir: FileSystemDirectoryHandle): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind !== "file") continue;
    const fh = h as FileSystemFileHandle;
    out.push({ name, path: name, bytes: async () => new Uint8Array(await (await fh.getFile()).arrayBuffer()) });
  }
  return out;
}

/**
 * The files of a ROM-backup .tar, for `importDump`: the archive must hold one top folder with the bank files and
 * SHA256SUMS in it (as `dumpTar` writes it; a leading "./" is allowed). Anything else is refused, in words. Files
 * macOS adds (`._name`, `.DS_Store`) and other files beside the banks are left out; the check that follows decides
 * whether what is left is a whole backup.
 */
export function fromTar(data: Uint8Array): { ok: true; files: PickedFile[] } | { ok: false; why: string } {
  let entries;
  try {
    entries = readTar(data);
  } catch (e) {
    return { ok: false, why: `That file can't be read: ${e instanceof Error ? e.message : String(e)}.` };
  }
  const parts = (p: string) => p.replace(/^(\.\/)+/, "").split("/").filter((x) => x !== "" && x !== ".");
  const wanted = entries.filter((e) => WANTED.has(parts(e.path).at(-1) ?? ""));
  if (!wanted.length) return { ok: false, why: "That archive holds no bank_NN.bin files or SHA256SUMS: it is not an SR-18 ROM backup." };
  const folders = new Set(wanted.map((e) => (parts(e.path).length === 2 ? (parts(e.path)[0] as string) : "")));
  if (folders.has("") || folders.size !== 1) {
    return {
      ok: false,
      why: "That archive is not laid out as a ROM backup: its bank_NN.bin files and SHA256SUMS must sit together in one folder at the top of the archive (as this page downloads it).",
    };
  }
  const files = wanted.map((e) => {
    const name = parts(e.path).at(-1) as string;
    return { name, path: parts(e.path).join("/"), bytes: async () => e.data };
  });
  return { ok: true, files };
}
