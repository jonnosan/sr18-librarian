/** The factory sounds put back from the backup, on the page: compare first, then the sectors that differ. */
import { type CompareEnd, type WriteEnd, type WriteStep, compare, offerPutBackAnyway, putBack, putBackWord } from "../jobs/soundrom";
import { DEFAULT_STUB, type Stub } from "../write/stub";
import type { Files } from "./files";
import { Connection, Task } from "./task";

export class FactorySounds extends Task<FactorySounds> {
  stub: Stub = DEFAULT_STUB;
  step: WriteStep | null = null;
  /** the sectors that differ, from the last comparison */
  bad: number[] | null = null;
  end: Exclude<WriteEnd | CompareEnd, { end: "report" }> | null = null;
  /** ticked: nothing else plays the unit */
  alone = false;
  typed = "";
  private stopper = new AbortController();
  private version = 0;

  constructor(private readonly files: Files) {
    super(files.m);
    // a comparison, and a refusal with the way round it, belong to one unit and one backup. A write that stopped stays said: its journal has it too
    const drop = () => {
      if (this.step) return;
      this.set({ bad: null, typed: "", alone: false, end: this.end?.end === "refused" ? null : this.end });
    };
    const connection = new Connection(this.m, drop);
    this.of = () => connection.id;
    files.on(() => {
      if (files.version !== this.version) (this.version = files.version), drop();
    });
  }
  private readonly of: () => object;

  /** What was refused and may be put back all the same, or null. */
  get anyway(): number[] | null {
    const e = this.end;
    return e?.end === "refused" && e.sectors && this.bad && offerPutBackAnyway(this.bad, e.sectors, e.stock ?? []) ? e.sectors : null;
  }
  async compare(): Promise<void> {
    const p = this.m.place;
    if (!p || this.step) return;
    const of = this.of(), version = this.files.version;
    this.stopper = new AbortController();
    this.set({ step: { step: "preparing", what: "Checking the ROM backup…" }, bad: null, end: null, typed: "" });
    const end = await compare(p, { tell: (step) => this.set({ step }), stop: this.stopper.signal, stub: this.stub });
    this.step = null;
    if (of !== this.of() || version !== this.files.version) return this.set({ bad: null, end: null });
    this.set(end.end === "report" ? { bad: end.bad } : { end });
    this.m.tell("files");
  }
  /** `anyway`: the refused ones too, by the owner's typed word. */
  async putBack(anyway = false): Promise<void> {
    const p = this.m.place, { bad } = this, more = anyway ? this.anyway : [];
    if (!p || this.step || !bad?.length || !this.alone || !more || (anyway && this.typed.trim() !== putBackWord(more.length))) return;
    this.stopper = new AbortController();
    this.set({ step: { step: "preparing", what: "Checking the ROM backup…" }, end: null, typed: "" });
    const end = await putBack(p, bad, { tell: (step) => this.set({ step }), stop: this.stopper.signal, stub: this.stub }, more);
    if (end.end === "done") this.files.factory = null;
    // a second write is a second word; after a refusal the comparison stays, since the way round it is made of both
    this.set({ step: null, end, alone: false, bad: end.end === "refused" ? bad : null });
    this.m.tell("files");
  }
  stop(): void {
    this.stopper.abort();
  }
}
