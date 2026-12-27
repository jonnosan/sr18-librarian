/** Before stock 1.02: is the sound ROM factory? The check, and what its owner says where it can't tell (jobs/stock.ts has the rules). */
import { DEMO_EDIT_AT, demoRom } from "../demo";
import { type StockResult, checkStock, stockGate } from "../jobs/stock";
import type { Files } from "./files";
import { Connection, Task } from "./task";

export class StockSounds extends Task<StockSounds> {
  result: StockResult = { is: "none" };
  checking: { k: number; n: number; against: string } | null = null;
  typed = "";
  /** only on a Demo unit: compared with SOUNDROM V1.06d, which it isn't */
  builtIn = false;

  constructor(private readonly files: Files) {
    super(files.m);
    // An XR20's factory sounds are not the set this page has: its Demo unit fails that check, as a real one would
    new Connection(this.m, () => !this.checking && this.reset(this.m.demoNow?.sim.product === "xr20"));
    this.m.on("state", () => this.lost !== this.wasLost && ((this.wasLost = this.lost), this.tell()));
  }
  private wasLost = false;
  private reset(builtIn = this.builtIn) {
    this.m.stockOk = false;
    this.set({ result: { is: "none" }, typed: "", builtIn });
  }
  /** The check passed, but the page has lost the unit since. */
  get lost() {
    return this.result.is !== "none" && !this.checking && !!this.gate && !this.m.stockOk;
  }
  get gate() {
    const p = this.m.place;
    return p ? stockGate(p, this.result, this.files.ok, this.typed) : null;
  }
  private open() {
    this.m.stockOk = !!this.gate;
    this.m.install.tell();
  }
  async check(own = false): Promise<void> {
    const p = this.m.place;
    if (!p || this.checking || this.m.link.holds || this.m.link.hushed) return;
    this.reset();
    this.set({ checking: { k: 0, n: 252, against: "" } });
    const result = await checkStock(p, { own, builtIn: this.builtIn, progress: (k, n, against) => this.set({ checking: { k, n, against } }) });
    this.checking = null;
    if (this.m.place?.unit === p.unit) this.result = result;
    this.open();
    this.m.tell("files");
    this.tell();
  }
  /** "yes" for the silent unit's tick, or the word for a sound ROM the page doesn't know. */
  say(typed: string): void {
    this.typed = typed;
    this.open();
    this.tell();
  }
  compareWith(builtIn: boolean): void {
    if (!this.checking) this.reset(builtIn);
  }

  // ---- the Demo unit: one of its sounds changed, and back
  get demoEdited() {
    return this.m.demoNow?.sim.nor.read(DEMO_EDIT_AT, 1)[0] !== demoRom()[DEMO_EDIT_AT];
  }
  demoEdit(): void {
    const sim = this.m.demoNow?.sim;
    if (!sim || this.checking) return;
    sim.writeNor(DEMO_EDIT_AT, [(sim.nor.read(DEMO_EDIT_AT, 1)[0] as number) ^ 0x5a]);
    this.reset();
  }
}
