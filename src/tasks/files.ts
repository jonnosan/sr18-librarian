/** What this browser holds for the unit in hand: its ROM backup and whether that is a way back, the saved patterns and songs, and writes that stopped
 *  half-way. Looked at again whenever one of these may have changed, never while a job is at work on the files. */
import type { JournalState } from "../write/journal";
import { DumpReader, type DumpStatus, dumpStatus } from "../rom/dumpstore";
import type { Safety } from "../rom/sums";
import { type Kept, brokenImport, keptBeside, tidyImport } from "../jobs/backup";
import { type SavedBuild, savedBuilds } from "../jobs/builds";
import { backupSafety, unfinished } from "../jobs/soundrom";
import { savedDumps } from "../jobs/usermemory";
import { Task } from "./task";

/** A Drum Set as it is written: a build's files, and what the page says of it. */
export interface DrumSetBuild {
  label: string;
  files: Map<string, Uint8Array>;
  kit: number;
  name: string;
  sectors: number;
  pads: { pad: number; host: string; slot: string; wav: Uint8Array }[];
}
export interface Stopped { journal: JournalState; part: number[] }

export function buildOfSaved(s: SavedBuild): DrumSetBuild | null {
  try {
    const j = JSON.parse(new TextDecoder().decode(s.files.get("bank.json"))) as { kit: number; name: string; sectors: string[]; pads: { pad: number; host: string; slot: string; file: string }[] };
    return { label: s.file, files: s.files, kit: j.kit, name: j.name, sectors: j.sectors.length, pads: j.pads.map((p) => ({ pad: p.pad, host: p.host, slot: p.slot, wav: s.files.get(p.file) as Uint8Array })) };
  } catch {
    return null;
  }
}

export class Files extends Task<Files> {
  label = "";
  /** null: being looked at */
  safety: Safety | null = null;
  status: DumpStatus | null = null;
  labels: string[] = [];
  dumps: string[] = [];
  /** a Drum Set whose write stopped, with its files if this browser still has them */
  drumset: (Stopped & { build: DrumSetBuild | null }) | null = null;
  /** what else lies under this name */
  kept: Kept = { dumps: [], drumsets: 0, notes: false };
  /** the factory sounds, being put back */
  factory: Stopped | null = null;
  /** counts the backups: another one here, and what was found out with the one before doesn't stand any more */
  version = 0;
  private turn = 0;
  private due = false;

  begin(): this {
    this.m.on("files", () => void this.look());
    this.m.on("state", () => {
      if (this.label !== this.m.label || (this.due && !this.m.link.holds)) void this.look();
    });
    void this.m.ready.then(() => this.look());
    return this;
  }
  /** The backup itself was changed: made, imported, deleted. */
  changed(): void {
    this.version++;
    this.safety = null; // being looked at: what was found out with the one before says nothing of this one
    this.tell();
    void this.look();
  }
  /** The backup is whole and passes its sums. */
  get ok() {
    return this.safety?.ok === true;
  }
  /** Only a part of a backup that was brought in lies here: nothing goes on from it. */
  get torn() {
    return !!this.status && brokenImport(this.status);
  }
  async look(): Promise<void> {
    const p = { stores: this.m.stores, label: this.m.label }, turn = ++this.turn;
    if (p.label !== this.label) Object.assign(this, { label: p.label, safety: null, status: null, dumps: [], kept: { dumps: [], drumsets: 0, notes: false }, drumset: null, factory: null, version: this.version + 1 }), this.tell();
    if ((this.due = !!this.m.link.holds)) return this.tell(); // the job says how it goes, and this is looked at when it has ended
    if (!(await tidyImport(this.m).catch(() => true)) && this.m.link.holds) return void (this.due = true);
    if (turn !== this.turn) return;
    const store = p.stores.open(p.label), none = () => null;
    const [status, labels, dumps, safety, factory, stopped, beside] = await Promise.all([
      dumpStatus(store).catch(none), p.stores.labels().catch(() => []), savedDumps(p).catch(() => []), backupSafety(p), unfinished(p, "factory").catch(none), unfinished(p).catch(none), keptBeside(p).catch(none),
    ]);
    let drumset: Files["drumset"] = null;
    if (stopped) {
      const builds = await DumpReader.open(store).then((r) => savedBuilds(store, r.read)).catch(() => []), b = builds.find((x) => x.sha === stopped.journal.build);
      drumset = { ...stopped, build: b ? buildOfSaved(b) : null };
    }
    if (turn === this.turn) this.set({ status, labels, dumps, safety, factory, drumset, ...(beside ? { kept: beside } : {}) });
  }
}
