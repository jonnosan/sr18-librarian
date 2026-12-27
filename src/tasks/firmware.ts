/** After an install: did it take? And one sound-ROM sector put back through the update mode. The steps themselves are the kit's installer (src/install.ts)
 *  and src/recovery.ts. */
import type { DemoUnit } from "../demo";
import { type Landed, landed } from "../install";
import { SECTOR } from "../loader/download";
import { DEFAULT_SECTOR, type Rebuilt, rebuild, sectorWords } from "../recovery";
import { later } from "jtx-panel-kit/core/timer";
import { DumpReader } from "../rom/dumpstore";
import { errorText } from "../unit";
import type { Model } from "../model";
import { type Said, Task } from "./task";

export class Took extends Task<Took> {
  /** "asking": it was asked who it is, for a minute */
  is: "none" | "asking" | "checking" = "none";
  landed: Landed | null = null;
  /** nobody answered in that minute */
  silent = false;
  /** V2.07 answered after a send that this page didn't see to its end (it was loaded again): nobody has looked yet whether every byte landed */
  unchecked = false;
  private of: unknown = null;

  constructor(m: Model) {
    super(m);
    m.on("state", () => this.look());
    m.install.on(() => {
      const { state } = m.install.job;
      if (state.is === "running" && this.of !== state) (this.of = state), (this.landed || this.is !== "none" || this.silent) && this.set({ is: "none", landed: null, silent: false }); // another one is on its way
    });
  }
  /** The unit runs again, by its owner's word. */
  async ask(): Promise<void> {
    const { m } = this, { install } = m;
    if (install.busy) return;
    this.set({ is: "asking", landed: null, silent: false });
    install.ask();
    if (install.practice) {
      const u = m.practised;
      u?.powerCycle();
      m.startDemo(u?.kind.id);
      m.expect(6000); // it takes its time to start, as a real one does
    } else if (m.mode === "unit" || (await m.connect())) m.expect();
    else return this.set({ is: "none" });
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
      this.unchecked = true;
      return void job.runs();
    }
    if (this.is !== "asking") return;
    if (m.linked && m.found) {
      if (way === "on" && images?.on.bytes.length && practice === (m.mode === "demo")) void this.check();
      else this.set({ is: "none" });
    } else if (m.gaveUp) {
      this.set({ is: "none", silent: true });
      if (way === "off" && !practice) void m.install.job.runs(); // as it should be on stock 1.02
    }
  }
  /** Every byte of the image that was sent, hashed on the unit. */
  async check(): Promise<void> {
    const { unit, install } = this.m, sent = install.images?.on.bytes;
    if (!unit || !sent?.length || this.is === "checking") return;
    this.set({ is: "checking", landed: null });
    const got = await landed(unit, sent);
    if (got.is === "whole" && !install.practice) await install.job.runs();
    this.set({ is: "none", landed: got, ...(got.is === "whole" ? { unchecked: false } : {}) });
  }
}

export class Sector extends Task<Sector> {
  base = DEFAULT_SECTOR;
  /** the one that a stopped write named */
  named: number | null = null;
  built: Rebuilt | null = null;
  busy = false;
  said: Said | null = null;

  constructor(m: Model) {
    super(m);
    m.recovery.on(() => this.tell());
    m.on("files", () => !m.recovery.open && this.built && this.set({ built: null }));
    m.on("state", () => {
      if (m.label !== this.label) (this.label = m.label), !m.recovery.open && this.set({ built: null, said: null }); // made from the backup of another unit
    });
  }
  private label = this.m.label;
  choose(base: number, named = false): void {
    if (this.m.recovery.open) return;
    this.set({ base, built: null, said: null, ...(named ? { named: base } : {}) });
  }
  async build(): Promise<void> {
    const { m } = this, p = m.place ?? { unit: null as never, demo: m.mode === "demo", stores: m.stores, label: m.label };
    this.set({ busy: true, built: null, said: null });
    try {
      this.built = await rebuild(p, this.base);
    } catch (e) {
      this.said = { text: errorText(e), bad: true };
    }
    this.set({ busy: false });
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
