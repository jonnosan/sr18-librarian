/** The ROM backup on the page: making it, going on with it, and taking it out of the browser and in again. */
import { keepFile } from "jtx-panel-kit/files/save";
import { type BackupEnd, type BackupProgress, backUp, importBackup, removeBackup, secondsLeft, writeSums } from "../jobs/backup";
import { duration } from "../jobs/job";
import { dumpTar, exportToDirectory, folderName, fromTar, type PickedFile } from "../rom/transfer";
import { errorText } from "../unit";
import type { Files } from "./files";
import { type Said, Task } from "./task";

export type DirectoryPicker = (o: object) => Promise<FileSystemDirectoryHandle>;
export const folderPicker = () => (globalThis as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
const cancelled = (e: unknown) => e instanceof Error && e.name === "AbortError";
const BUSY = "a backup is running in another tab of this page. Finish or pause it there first.";

export class Backup extends Task<Backup> {
  running = false;
  progress: BackupProgress | null = null;
  end: BackupEnd | null = null;
  /** something with the files, in words */
  busy = "";
  said: Said | null = null;
  private stop = new AbortController();

  constructor(private readonly files: Files) {
    super(files.m);
    files.on(() => {
      if (this.of !== files.label) (this.of = files.label), !this.running && this.set({ end: null, said: null, progress: null });
    });
  }
  private of = "";

  /** Bytes that are in, also while it runs. */
  get stored() {
    return (this.progress && this.running ? this.progress.status.bytes : this.files.status?.bytes) ?? 0;
  }
  get left() {
    return duration(secondsLeft(this.running ? this.progress : null, this.stored, this.m.mode === "demo"));
  }
  async start(): Promise<void> {
    const p = this.m.place;
    if (!p || this.running) return;
    this.stop = new AbortController();
    this.set({ running: true, progress: null, end: null, said: null });
    const end = await backUp(p, { progress: (progress) => this.set({ progress }), stop: this.stop.signal });
    this.set({ running: false, end });
    this.files.changed();
  }
  pause(): void {
    this.stop.abort();
  }

  // ---- the files
  private async doing(busy: string, fn: () => Promise<Said | null>): Promise<void> {
    if (this.busy) return;
    this.set({ busy, said: null });
    let said: Said | null;
    try {
      said = await fn();
    } catch (e) {
      said = cancelled(e) ? null : { text: errorText(e), bad: true };
    }
    this.set({ busy: "", said });
  }
  private async take(files: PickedFile[]): Promise<Said> {
    const r = await importBackup(this.m, this.m.holdsFiles, files, (k, n) => this.set({ busy: `Checking and copying… ${Math.round((100 * k) / n)}%` }));
    this.set({ end: null });
    this.files.changed();
    return r.ok ? { text: `Imported: ${r.note}.`, bad: false } : { text: `Not imported: ${r.why}`, bad: true };
  }
  takeFolder(files: () => Promise<PickedFile[]> | PickedFile[]): Promise<void> {
    return this.doing("Checking the folder…", async () => this.take(await files()));
  }
  takeTar(f: Blob): Promise<void> {
    return this.doing("Reading the archive…", async () => {
      const picked = await f.arrayBuffer().then((b) => fromTar(new Uint8Array(b)), (e: unknown) => ({ ok: false as const, why: `That file can't be read: ${errorText(e)}.` }));
      return picked.ok ? this.take(picked.files) : { text: `Not imported: ${picked.why}`, bad: true };
    });
  }
  giveFolder(): Promise<void> {
    const pick = folderPicker(), store = this.m.stores.open(this.m.label);
    return this.doing("Writing the files…", async () => (pick ? { text: `Written to the folder ${await exportToDirectory(store, await pick({ mode: "readwrite" }))}.`, bad: false } : null));
  }
  giveTar(): Promise<void> {
    const { label } = this.m, store = this.m.stores.open(label);
    return this.doing("Building the .tar…", async () => {
      const got = await keepFile(`${folderName(label)}.tar`, new Uint8Array(await new Blob((await dumpTar(store)) as Uint8Array<ArrayBuffer>[]).arrayBuffer()));
      return { saved: { text: "Saved.", bad: false }, given: { text: "Handed to the browser as a download. Look that it is there, and whole (about 32 MB).", bad: false }, no: null, failed: { text: "It could not be written there: what lies there now is not a whole backup. Choose another place.", bad: true } }[got];
    });
  }
  sums(): Promise<void> {
    return this.doing("Writing SHA256SUMS…", async () => {
      const r = await writeSums(this.m, this.m.holdsFiles);
      this.files.changed();
      return r === "busy" ? { text: `Not written: ${BUSY}`, bad: true } : null;
    });
  }
  remove(): Promise<void> {
    return this.doing("Deleting…", async () => {
      const r = await removeBackup(this.m, this.m.holdsFiles);
      this.set({ end: null });
      this.files.changed();
      return r === "busy" ? { text: `Not deleted: ${BUSY}`, bad: true } : { text: "Deleted from this browser.", bad: false };
    });
  }
}
