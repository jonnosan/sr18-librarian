/**
 * The install's write-ahead journal: one small JSON file in the browser's store (the same DumpStore interface the
 * ROM backup uses, so OPFS in the page and memory in the tests), rewritten before each sector's erase and after its
 * verify. A sector whose last state is "erasing" may be part-written (a stop, a closed tab, a power cut): running the
 * install again reads it back as its base, or Recovery rebuilds it from the backup. The journal names the build (a
 * SHA-256 over the plan's sectors and target hashes) and the stub, so a different build is not taken for this one.
 */
import { sha256Hex } from "../rom/sums";
import type { DumpStore } from "../rom/dumpstore";
import { hash16 } from "./hash";
import type { SectorNote } from "./sector";

export const JOURNAL = "install-journal.json";

export interface JournalSector {
  sector: number;
  base: number | null;
  target: number;
  state: "planned" | "erasing" | "written";
}

export interface JournalState {
  build: string;
  stub: 1 | 2;
  started: string;
  finished: string | null;
  sectors: JournalSector[];
  /** When the build's user memory (restore.syx) was written after the sound ROM (the page's second step). */
  restored?: string | null;
}

/** SHA-256 over each sector's base address and target hash16: what the journal calls a build. */
export async function buildSha(sectors: [number, Uint8Array][]): Promise<string> {
  const text = sectors.map(([s, img]) => `${s.toString(16)} ${hash16(img).toString(16)}`).join("\n");
  return sha256Hex(new TextEncoder().encode(text));
}

export class InstallJournal {
  state: JournalState | null = null;

  constructor(
    readonly store: DumpStore,
    readonly name = JOURNAL,
    readonly now: () => Date = () => new Date(),
  ) {}

  /** The journal as stored (null when there is none or it does not parse). */
  async load(): Promise<JournalState | null> {
    if ((await this.store.size(this.name)) === null) return (this.state = null);
    try {
      this.state = JSON.parse(new TextDecoder().decode(await this.store.read(this.name))) as JournalState;
    } catch {
      this.state = null;
    }
    return this.state;
  }

  private async save(): Promise<void> {
    await this.store.put(this.name, new TextEncoder().encode(JSON.stringify(this.state, null, 1) + "\n"));
  }

  /** Start (or carry on) a run of this build: a journal of another build or stub is replaced. */
  async begin(sectors: [number, Uint8Array][], stub: 1 | 2): Promise<JournalState> {
    const build = await buildSha(sectors);
    const old = await this.load();
    if (old && old.build === build && old.stub === stub && !old.finished) return old;
    this.state = {
      build, stub, started: this.now().toISOString(), finished: null,
      sectors: sectors.map(([s, img]) => ({ sector: s, base: null, target: hash16(img), state: "planned" })),
    };
    await this.save();
    return this.state;
  }

  /** The sector writer's hook: before each erase and after each verify (sectors put back are added). */
  note = async (n: SectorNote): Promise<void> => {
    if (!this.state) throw new Error("journal: begin() first");
    let e = this.state.sectors.find((x) => x.sector === n.sector && x.target === n.target);
    if (!e) this.state.sectors.push((e = { sector: n.sector, base: n.base, target: n.target, state: "planned" }));
    e.base = n.base;
    e.state = n.state;
    await this.save();
  };

  async finish(): Promise<void> {
    if (!this.state) return;
    this.state.finished = this.now().toISOString();
    await this.save();
  }

  /** The user memory has been written too: the whole job is over. */
  async markRestored(): Promise<void> {
    if (!this.state) return;
    this.state.restored = this.now().toISOString();
    await this.save();
  }

  /** Forget the journal (a finished job the page no longer needs to offer). */
  async clear(): Promise<void> {
    this.state = null;
    await this.store.remove(this.name);
  }

  /** Sectors last seen being erased and never verified: possibly part-written. */
  partWritten(): number[] {
    return (this.state?.sectors ?? []).filter((x) => x.state === "erasing").map((x) => x.sector);
  }
}
