/**
 * The Demo units: the simulator (src/sim) behind the kit's port. A Demo unit lives as long as the page, so flashing
 * one changes how it answers after its power cycle, and it can be switched on in Download Ready (hold REC). No Alesis
 * bytes: its app is made by a rule (loader/firmware.ts), its sounds in code (rom/buildrom.ts).
 */
import type { DemoPort } from "jtx-panel-kit/core/link";
import type { Stream } from "jtx-panel-kit/install/send";
import { SETUP, allocate, fileKey, restoreMessages, setupFile } from "./formats/sr18file";
import { APP_AT, demoStockImage, demoV207Image } from "./loader/firmware";
import { buildRom, demoRomSpec } from "./rom/buildrom";
import { type SimOptions, SimSR18 } from "./sim/sim";

export interface DemoKind {
  id: string;
  name: string;
  opts: SimOptions;
  /** Starts on the made-up stock 1.02 app. */
  stock?: boolean;
}
/**
 * All but the error one run whatever app their NOR holds (`os: "auto"`): the stock ones start on the made-up stock
 * 1.02 app, the V2.07 ones on the made-up V2.07. The XR20 one is the same unit with the app's product byte set (and
 * the XR20 reply header).
 */
export const DEMOS: readonly DemoKind[] = [
  { id: "demo-v207", name: "Demo unit A: starts on V2.07", opts: { os: "auto" } },
  { id: "demo-stock-thru", name: "Demo unit B: starts on stock 1.02, MIDI THRU on", opts: { os: "auto", thru: true }, stock: true },
  { id: "demo-stock", name: "Demo unit C: starts on stock 1.02, MIDI THRU off", opts: { os: "auto" }, stock: true },
  { id: "demo-xr20", name: "Demo unit D: an Akai XR20, starts on V2.07", opts: { os: "auto", product: "xr20" } },
  { id: "demo-error", name: "Demo unit E: always answers the check with an error", opts: { os: "V2.07", refuse: { 0: [0] } } },
];
/** Every Demo unit keeps its ROM backup in this folder. */
export const DEMO_LABEL = "Demo unit";
/** The NOR byte the Demo unit garbles on the line, once (bank 0, its third sector). */
export const DEMO_GARBLE = 0x40000 + 0x1234;

let rom: Uint8Array | null = null;
/** The Demo unit's NOR from 0: a made-up V2.07 app at 0x20000 and a sound ROM made in code. */
export function demoRom(): Uint8Array {
  if (!rom) {
    rom = buildRom(demoRomSpec());
    rom.set(demoV207Image(), APP_AT);
  }
  return rom;
}

const units = new Map<string, DemoUnit>();
/** Demo unit `id` as it stands: the same one each time it is asked for. */
export function demoUnit(id: string): DemoUnit {
  const kind = DEMOS.find((d) => d.id === id) ?? (DEMOS[0] as DemoKind);
  let u = units.get(kind.id);
  if (!u) units.set(kind.id, (u = new DemoUnit(kind)));
  return u;
}
/** Forget the Demo units (the tests start each from its factory state). */
export const resetDemos = () => units.clear();

export class DemoUnit implements DemoPort {
  readonly name: string;
  readonly sim: SimSR18;
  constructor(readonly kind: DemoKind = DEMOS[0] as DemoKind) {
    this.name = kind.name;
    this.sim = new SimSR18({ ...kind.opts, strict: false, realtime: true, label: kind.name });
    this.sim.writeNor(0, demoRom());
    if (kind.stock) this.sim.writeNor(APP_AT, demoStockImage());
    this.sim.powerCycle(); // "auto": the app in the NOR decides whether the monitor answers
    this.sim.garble(DEMO_GARBLE); // one byte garbled on the way, once: the backup reads that sector again
  }
  send(m: Uint8Array): void {
    this.sim.send(m);
    this.sim.drain(); // its answers were heard by `listen`: none waits to be read
  }
  listen(fn: (m: Uint8Array) => void): () => void {
    return this.sim.listen(fn);
  }
  /** It goes on living: the next connection finds it as it was left. */
  close(): void {
    this.sim.close();
  }
  /** It runs the made-up stock 1.02 now, which answers nothing. */
  get stock(): boolean {
    return this.sim.os === "1.02";
  }
  /** The other firmware put into it, without the steps, and switched on. */
  become(stock: boolean): void {
    if (this.stock === stock && this.sim.mode === "app") return;
    this.sim.writeNor(APP_AT, stock ? demoStockImage() : demoV207Image());
    this.sim.powerCycle();
  }
  /** Off and on again; `hold` REC for Download Ready. */
  powerCycle(hold: "REC" | null = null): void {
    this.sim.powerCycle(hold);
  }
  /** A way to its boot loader for a stream; `pulled`: how many messages get through before its cable is pulled. */
  stream(pulled = Infinity): Stream {
    let n = 0;
    const lost = () => (n >= pulled ? "The MIDI port has gone." : null);
    return {
      lost,
      send: (m) => {
        const why = lost();
        if (why) throw new Error(why);
        n++;
        this.sim.send(m);
      },
    };
  }
}

/**
 * A small user-memory dump for the Demo unit's SEND OUT MIDI: the factory Setup alone, as made in code (no patterns,
 * songs or Drum Sets), laid out as the unit's file system, so it restores as a real backup would.
 */
export function demoDump(): Uint8Array[] {
  return restoreMessages(allocate(new Map([[fileKey(SETUP, 0), setupFile(null)]])));
}
/** The byte that "change one of its sounds" changes: in the sector with the Demo unit's first samples. */
export const DEMO_EDIT_AT = 0x90000 + 0x40;
