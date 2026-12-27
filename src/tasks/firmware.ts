/** After an install: did it take? And one sound-ROM sector put back through the update mode. The steps themselves are the kit's installer (src/install.ts)
 *  and src/recovery.ts. */
import type { DemoUnit } from "../demo";
import { type Landed, type LandedNote, landed, landedNote, noteLanded } from "../install";
import { SECTOR } from "../loader/download";
import { DEFAULT_SECTOR, type Rebuilt, rebuild, sectorWords } from "../recovery";
import { later } from "jtx-panel-kit/core/timer";
import { DumpReader } from "../rom/dumpstore";
import { errorText } from "../unit";
import type { Model } from "../model";
import type { Files } from "./files";
import { type Said, Task } from "./task";

export class Took extends Task<Took> {
  /** "asking": it was asked who it is, for a minute */
  is: "none" | "asking" | "checking" = "none";
  landed: Landed | null = null;
  /** nobody answered in that minute */
  silent = false;
  private of: unknown = null;
  private done: unknown = null;

  constructor(m: Model) {
    super(m);
    m.on("state", () => this.look());
    m.install.on(() => {
      const { state } = m.install.job;
      // written down in the same moment as the install's end, for a page that is closed now
      if (state.is === "done" && !m.install.practice && this.done !== state) (this.done = state), noteLanded(m.install.way === "on" ? "unchecked" : "stock");
      if (state.is === "running" && this.of !== state) (this.of = state), (this.landed || this.is !== "none" || this.silent) && this.set({ is: "none", landed: null, silent: false }); // another one is on its way
    });
  }
  /** What is known of the last install on a real unit, also after the page was loaded again. */
  get note(): LandedNote | null {
    return landedNote();
  }
  /** Its owner says that it is all right. */
  forget(): void {
    noteLanded(null);
    this.tell();
    this.m.tell();
  }
  /** The unit runs again, by its owner's word. */
  async ask(): Promise<void> {
    const { m } = this, { install } = m;
    if (install.busy) return;
    const here = m.mode === "unit";
    // before anything is asked: the minute counts from the first question, and what went unanswered earlier says nothing
    if (here && !install.practice) m.expect();
    this.set({ is: "asking", landed: null, silent: false });
    install.ask();
    if (install.practice) {
      const u = m.practised;
      u?.powerCycle();
      m.startDemo(u?.kind.id);
      m.expect(6000); // it takes its time to start, as a real one does
    } else if (!here) {
      if (!(await m.connect())) return this.set({ is: "none" });
      m.expect();
    }
    this.look();
    const again = () => { // that a minute is over is nobody's news
      this.look();
      if (this.is === "asking") later(again, 1000);
    };
    later(again, 1000);
  }
  private look() {
    const { m } = this, { way, images, practice, job } = m.install;
    if (this.is === "none" && m.mode === "unit" && m.linked && job.unasked && !practice && job.state.is === "none") {
      return void job.runs(); // it runs: that much is known. Whether all of it is there is `note`'s
    }
    if (this.is !== "asking") return;
    if (m.linked && m.found) {
      if (way === "on" && images?.on.bytes.length && practice === (m.mode === "demo")) void this.check();
      else this.set({ is: "none" });
    } else if (m.gaveUp) {
      this.set({ is: "none", silent: true });
      if (way === "off" && !practice) noteLanded(null), void m.install.job.runs(); // as it should be on stock 1.02
    }
  }
  /** Every byte of the image that was sent, hashed on the unit. */
  async check(): Promise<void> {
    const { unit, install } = this.m, sent = install.images?.on.bytes;
    if (!unit || !sent?.length || this.is === "checking") return;
    this.set({ is: "checking", landed: null });
    const got = await landed(unit, sent);
    if (this.m.mode === "unit" && got.is !== "unknown") noteLanded(got.is === "whole" ? null : "torn");
    if (got.is === "whole" && !install.practice) await install.job.runs();
    this.set({ is: "none", landed: got });
    this.m.tell(); // the line at the top
  }
}

export class Sector extends Task<Sector> {
  base = DEFAULT_SECTOR;
  /** the one that a stopped write named */
  named: number | null = null;
  built: Rebuilt | null = null;
  busy = false;
  said: Said | null = null;

  constructor(private readonly files: Files) {
    super(files.m);
    const { m } = files;
    m.recovery.on(() => (this.stale(), this.tell()));
    files.on(() => this.stale());
    m.on("state", () => {
      if (m.label !== this.label) (this.label = m.label), !m.recovery.open && this.set({ built: null, said: null }); // made from the backup of another unit
    });
  }
  private label = this.m.label;
  /** which backup it was made from (tasks/files.ts `version`) */
  private version = 0;
  /** The backup it was made from isn't there any more, or another one is. */
  private stale() {
    if (this.built && !this.m.recovery.open && this.version !== this.files.version) this.set({ built: null });
  }
  choose(base: number, named = false): void {
    if (this.m.recovery.open) return;
    this.set({ base, built: null, said: null, ...(named ? { named: base } : {}) });
  }
  async build(): Promise<void> {
    const { m, base, files } = this, { version } = files, of = m.unit, p = m.place ?? { unit: null as never, demo: m.mode === "demo", stores: m.stores, label: m.label };
    if (this.busy) return;
    this.set({ busy: true, built: null, said: null });
    let built: Rebuilt | null = null, said: Said | null = null;
    try {
      built = await rebuild(p, base);
    } catch (e) {
      said = { text: errorText(e), bad: true };
    }
    // that took a while: another unit or name, another sector or another backup may have been chosen
    if (base !== this.base || p.label !== m.label || p.demo !== (m.mode === "demo") || of !== m.unit || version !== files.version)
      (built = null), (said = { text: "Not kept: the unit, its name, its backup or the sector was changed meanwhile. Make it again.", bad: true });
    this.version = version;
    this.set({ busy: false, built, said });
  }

  // ---- on the Demo unit
  blank(u: DemoUnit): void {
    u.sim.writeNor(this.base, new Uint8Array(SECTOR).fill(0xff));
    this.set({ said: { text: `The Demo unit's ${sectorWords(this.base)} is blank now, as a write that stopped leaves it.`, bad: false } });
  }
  async compare(u: DemoUnit): Promise<void> {
    const { read } = await DumpReader.open(this.m.stores.open(this.m.label)), want = await read(this.base, SECTOR), got = u.sim.nor.read(this.base, SECTOR), same = want.every((b, i) => b === got[i]);
    this.set({ said: { text: `The Demo unit's ${sectorWords(this.base)} ${same ? "matches" : "differs from"} your backup${same ? " byte for byte" : ""}.`, bad: !same } });
  }
}
