/** The ROM backup on the page: making it, going on with it, and taking it out of the browser and in again. */
import { KeepAwake } from "jtx-panel-kit/core/guards";
import { keepFile } from "jtx-panel-kit/files/save";
import { type BackupEnd, type BackupProgress, backUp, importBackup, removeAll, removeBackup, removeDump, secondsLeft, waitFor, writeSums } from "../jobs/backup";
import { duration } from "../jobs/job";
import { dumpTar, exportToDirectory, folderName, fromTar, type PickedFile } from "../rom/transfer";
import { errorText } from "../unit";
import type { Files } from "./files";
import { type Said, Task } from "./task";

export type DirectoryPicker = (o: object) => Promise<FileSystemDirectoryHandle>;
export const folderPicker = () => (globalThis as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker;
const cancelled = (e: unknown) => e instanceof Error && e.name === "AbortError";

export class Backup extends Task<Backup> {
  running = false;
  progress: BackupProgress | null = null;
  end: BackupEnd | null = null;
  /** something with the files, in words */
  busy = "";
  said: Said | null = null;
  private stop = new AbortController();
  /** The kit keeps the computer awake during every long job, but doesn't say whether the browser lets it. This one is for what the page says. */
  private readonly wake = new KeepAwake();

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
  /** The browser keeps the computer awake just now: not in a hidden tab, and often not on a low battery. */
  get awake() {
    return this.wake.held;
  }
  async start(): Promise<void> {
    const p = this.m.place;
    if (!p || this.running || this.busy) return;
    this.stop = new AbortController();
    this.set({ running: true, progress: null, end: null, said: null });
    void this.wake.start().then(() => this.tell());
    const end = await backUp(p, { progress: (progress) => this.set({ progress }), stop: this.stop.signal });
    this.wake.stop();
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
  /** The files change: whatever comes of it, they are looked at again. `label`: the name they were meant for when it was asked for. */
  private async change(label: string, not: string, fn: () => Promise<Said | null>): Promise<Said | null> {
    if (label !== this.m.label) return { text: `${not}: another unit, or another name, was chosen meanwhile.`, bad: true };
    if (this.m.holds) return { text: `${not}: ${waitFor(this.m.holds)}`, bad: true }; // nothing was touched, so there is nothing to look at again
    this.end = null;
    try {
      return await fn();
    } catch (e) {
      return { text: `${not}: ${errorText(e)}`, bad: true };
    } finally {
      this.files.changed();
    }
  }
  private take(label: string, files: PickedFile[]): Promise<Said | null> {
    return this.change(label, "Not imported", async () => {
      const r = await importBackup(this.m, files, (k, n) => this.set({ busy: `Checking and copying… ${Math.round((100 * k) / n)}%` }));
      return r.ok ? { text: `Imported: ${r.note}.`, bad: false } : { text: `Not imported: ${r.why}`, bad: true };
    });
  }
  takeFolder(files: () => Promise<PickedFile[]> | PickedFile[]): Promise<void> {
    const { label } = this.m;
    return this.doing("Checking the folder…", async () => this.take(label, await files()));
  }
  takeTar(f: Blob): Promise<void> {
    const { label } = this.m;
    return this.doing("Reading the archive…", async () => {
      const picked = await f.arrayBuffer().then((b) => fromTar(new Uint8Array(b)), (e: unknown) => ({ ok: false as const, why: `That file can't be read: ${errorText(e)}.` }));
      return picked.ok ? this.take(label, picked.files) : { text: `Not imported: ${picked.why}`, bad: true };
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
    const { label } = this.m;
    return this.doing("Writing SHA256SUMS…", () => this.change(label, "Not written", async () => (await writeSums(this.m), null)));
  }
  /** After a question: `label` is the name that it asked about, and may not be the one of now any more. */
  remove(label = this.m.label, what: "backup" | "all" | { dump: string } = "backup"): Promise<void> {
    return this.doing("Deleting…", () => this.change(label, "Not deleted", async () => {
      await (what === "backup" ? removeBackup(this.m) : what === "all" ? removeAll(this.m) : removeDump(this.m, what.dump));
      return { text: "Deleted from this browser.", bad: false };
    }));
  }
}
