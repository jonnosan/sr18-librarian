/**
 * What the page is talking to: a real SR-18 over Web MIDI (in and out chosen separately), or one of the Demo
 * units (the simulator). One `Connection` holds the Port and the SR18 driver over it.
 */
import { SR18 } from "../core/monitor";
import type { Port } from "../core/port";
import { WebMidiPort } from "../core/port";
import { restoreMessages } from "../formats/sr18file";
import { buildRom, demoRomSpec } from "../rom/buildrom";
import { SimSR18, type SimOptions } from "../sim/sim";

export interface DemoKind {
  id: string;
  name: string;
  opts: SimOptions;
}

export const DEMOS: DemoKind[] = [
  { id: "demo-v207", name: "Demo unit: V2.07", opts: { os: "V2.07" } },
  { id: "demo-stock-thru", name: "Demo unit: stock 1.02, MIDI THRU on", opts: { os: "1.02", thru: true } },
  { id: "demo-stock", name: "Demo unit: stock 1.02, THRU off", opts: { os: "1.02" } },
  { id: "demo-error", name: "Demo unit: refuses ping (error reply)", opts: { os: "V2.07", refuse: { 0: [0] } } },
];

export interface Connection {
  kind: "midi" | "demo";
  /** The folder its ROM backup is kept in. */
  label?: string;
  port: Port;
  unit: SR18;
  sim?: SimSR18;
}

const sims = new Map<string, SimSR18>();

export function demoConnection(id: string): Connection {
  const kind = DEMOS.find((d) => d.id === id) ?? (DEMOS[0] as DemoKind);
  let sim = sims.get(kind.id);
  if (!sim) {
    sim = new SimSR18({ ...kind.opts, strict: false, realtime: true, label: kind.name });
    sim.writeNor(0, demoRom());
    sim.garble(DEMO_GARBLE); // one byte garbled on the way, once: the backup reads that sector again
    sims.set(kind.id, sim);
  }
  return { kind: "demo", port: sim, unit: new SR18(sim), sim, label: DEMO_LABEL };
}

export async function midiConnection(access: MIDIAccess, inId: string, outId: string): Promise<Connection> {
  const port = await WebMidiPort.open(access, inId, outId);
  return { kind: "midi", port, unit: new SR18(port) };
}

/** Every Demo unit keeps its ROM backup in this folder. */
export const DEMO_LABEL = "Demo unit";
/** The NOR byte the Demo unit garbles on the line, once (bank 0, its third sector). */
export const DEMO_GARBLE = 0x40000 + 0x1234;

let rom: Uint8Array | null = null;

/** The Demo unit's sound ROM: synthesised in code (src/rom/buildrom.ts), no Alesis bytes. */
export function demoRom(): Uint8Array {
  return (rom ??= buildRom(demoRomSpec()));
}

/** A small user-memory dump for the Demo unit's SEND OUT MIDI: three made-up blocks, no real patterns. */
export function demoDump(): Uint8Array[] {
  const blocks = [0, 1, 2].map((k) => Uint8Array.from({ length: 64 }, (_, i) => (i * 37 + 11 * k) & 0xff));
  return restoreMessages(blocks);
}
