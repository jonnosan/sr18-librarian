/** The owner's patterns, songs and Drum Sets on the page: saved from the unit's SEND OUT MIDI, and written back. */
import type { CapturedDump } from "../core/capture";
import { dumpSyx } from "../core/capture";
import { type UserBackup, type UserEnd, capture, captureName, checkUserBackup, keepDump, restoreUser } from "../jobs/usermemory";
import { errorText } from "../unit";
import { Connection, Task } from "./task";

/** `kept`: in this browser, also after the tab was closed. null: that is being found out */
export interface Captured { dump: CapturedDump; label: string; kept: boolean | null }

export class Capture extends Task<Capture> {
  listening = false;
  packets = 0;
  last: Captured | null = null;
  /** why it didn't begin, or how it broke off */
  why = "";
  private stopper = new AbortController();

  /** A whole one of the unit in hand, from this visit. */
  get whole(): Captured | null {
    return this.last?.dump.complete && this.last.label === this.m.label ? this.last : null;
  }
  async start(): Promise<void> {
    const p = this.m.place;
    if (!p || this.listening) return;
    this.stopper = new AbortController();
    this.set({ listening: true, packets: 0, why: "" });
    try {
      const dump = await capture(p.unit, this.stopper.signal, (packets) => this.set({ packets }));
      if (dump) {
        const got: Captured = { dump, label: p.label, kept: null };
        this.set({ listening: false, last: got });
        got.kept = await keepDump(p, dump);
        this.m.tell("files");
      }
    } catch (e) {
      this.why = errorText(e);
    }
    this.set({ listening: false });
  }
  stop(): void {
    this.stopper.abort();
  }
}

export type Source = { from: "captured" } | { from: "kept"; name: string } | { from: "file"; name: string; bytes: Uint8Array };
export class RestoreUser extends Task<RestoreUser> {
  source: Source | null = null;
  checked: UserBackup | { refused: string; detail?: string } | null = null;
  /** ticked: all of it may be replaced; nothing else plays the unit */
  replace = false;
  alone = false;
  writing: { done: number; total: number } | null = null;
  end: UserEnd | null = null;

  /** the name of the unit that the chosen copy is from. A file that its owner chose is from whatever he says */
  private of = "";

  constructor(private readonly capture: Capture) {
    super(capture.m);
    new Connection(this.m, () => this.set({ replace: false, alone: false, end: null, ...this.foreign })); // said of the unit before
    for (const topic of ["state", "files"] as const) this.m.on(topic, () => this.foreign && this.set({ replace: false, end: null, ...this.foreign }));
  }
  /** The chosen copy is another unit's, the demo unit's above all: it isn't chosen any more. */
  private get foreign() {
    return this.source && this.source.from !== "file" && this.of !== this.m.label && !this.writing ? { source: null, checked: null } : null;
  }
  async choose(source: Source): Promise<void> {
    if (this.writing) return;
    this.of = this.m.label;
    this.set({ source, checked: null, replace: false, end: null });
    let checked: RestoreUser["checked"] = null;
    try {
      if (source.from === "captured") {
        const got = this.capture.whole;
        if (got) checked = checkUserBackup(`the one captured ${got.dump.at.toLocaleString()}`, dumpSyx(got.dump));
      } else checked = checkUserBackup(source.name, source.from === "file" ? source.bytes : await this.m.stores.open(this.m.label).read(source.name));
    } catch (e) {
      checked = { refused: `It can't be read: ${errorText(e)}` };
    }
    if (this.source === source) this.set({ checked });
  }
  get can() {
    return this.free && !!this.checked && !("refused" in this.checked) && this.replace && this.alone && !this.writing;
  }
  async write(): Promise<void> {
    const p = this.m.place, b = this.checked;
    if (!p || !this.can || !b || "refused" in b || this.foreign) return;
    this.set({ writing: { done: 0, total: 1 }, end: null });
    const end = await restoreUser(p, b, (done, total) => this.set({ writing: { done, total } }));
    this.set({ writing: null, end, replace: false });
  }
}
export { captureName };
