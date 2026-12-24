/**
 * What the page is talking to: a real SR-18 over Web MIDI (in and out chosen separately), or one of the Demo
 * units (the simulator). One `Connection` holds the Port and the SR18 driver over it.
 */
import { SR18 } from "../core/monitor";
import type { Port } from "../core/port";
import { WebMidiPort, type TimedOutput } from "../core/port";
import { later } from "../core/timer";
import { portTap } from "../core/miditap";
import { APP_AT, demoStockImage, demoV207Image } from "../loader/firmware";
import { SETUP, allocate, fileKey, restoreMessages, setupFile } from "../formats/sr18file";
import { buildRom, demoRomSpec } from "../rom/buildrom";
import { SimSR18, type SimOptions } from "../sim/sim";

export interface DemoKind {
  id: string;
  name: string;
  opts: SimOptions;
  /** Starts on the made-up stock 1.02 app. */
  stock?: boolean;
}

/**
 * The Demo units. All but the error one run whatever app their NOR holds (`os: "auto"`), so flashing one in step 2
 * changes how it answers after a power cycle: the stock ones start on the made-up stock 1.02 app, the V2.07 ones
 * on the made-up V2.07. The XR20 one is the same unit with the app's product byte set (and the XR20 reply header).
 */
export const DEMOS: DemoKind[] = [
  { id: "demo-v207", name: "Demo unit A: starts on V2.07", opts: { os: "auto" } },
  { id: "demo-stock-thru", name: "Demo unit B: starts on stock 1.02, MIDI THRU on", opts: { os: "auto", thru: true }, stock: true },
  { id: "demo-stock", name: "Demo unit C: starts on stock 1.02, MIDI THRU off", opts: { os: "auto" }, stock: true },
  { id: "demo-xr20", name: "Demo unit D: an Akai XR20, starts on V2.07", opts: { os: "auto", product: "xr20" } },
  { id: "demo-error", name: "Demo unit E: always answers the check with an error", opts: { os: "V2.07", refuse: { 0: [0] } } },
];

export interface Connection {
  kind: "midi" | "demo";
  /** The folder its ROM backup is kept in. */
  label?: string;
  port: Port;
  unit: SR18;
  sim?: SimSR18;
  /**
   * Aborted when the connection ends (its MIDI port unplugged, or another port chosen): every request on `unit`
   * and every stream to the port stops with it. A Demo unit's never ends.
   */
  signal: AbortSignal;
  /** End it: abort `signal` with `why`, and let go of the port (a Demo unit's: nothing). */
  end(why?: string): void;
}

const sims = new Map<string, SimSR18>();

export function demoConnection(id: string): Connection {
  const kind = DEMOS.find((d) => d.id === id) ?? (DEMOS[0] as DemoKind);
  let sim = sims.get(kind.id);
  if (!sim) {
    sim = new SimSR18({ ...kind.opts, strict: false, realtime: true, label: kind.name });
    sim.writeNor(0, demoRom());
    if (kind.stock) sim.writeNor(APP_AT, demoStockImage());
    sim.powerCycle(); // "auto": the app in the NOR decides whether the monitor answers
    sim.garble(DEMO_GARBLE); // one byte garbled on the way, once: the backup reads that sector again
    // the MIDI log sees the Demo unit as it would a real port: what it is sent, and what it answers
    sim.onSent((m) => portTap.emit("out", m));
    sim.listen((m) => portTap.emit("in", m));
    sims.set(kind.id, sim);
  }
  return { kind: "demo", port: sim, unit: new SR18(sim), sim, label: DEMO_LABEL, signal: new AbortController().signal, end: () => undefined };
}

/**
 * A real unit on the ports chosen. Its driver sends nothing but a ping until a ping has answered as V2.07
 * (`requireAnswer`), and stops everything when the connection ends.
 */
export async function midiConnection(access: MIDIAccess, inId: string, outId: string): Promise<Connection> {
  const port = await WebMidiPort.open(access, inId, outId);
  const ctl = new AbortController();
  const unit = new SR18(port, { signal: ctl.signal, requireAnswer: true });
  return {
    kind: "midi",
    port,
    unit,
    signal: ctl.signal,
    end(why = "the connection to the unit ended") {
      if (!ctl.signal.aborted) ctl.abort(new Error(why));
      port.close();
    },
  };
}

/** Every Demo unit keeps its ROM backup in this folder. */
export const DEMO_LABEL = "Demo unit";
/** The NOR byte the Demo unit garbles on the line, once (bank 0, its third sector). */
export const DEMO_GARBLE = 0x40000 + 0x1234;

let rom: Uint8Array | null = null;

/**
 * The Demo unit's NOR from 0: a made-up V2.07 app at 0x20000 (src/loader/firmware.ts) and a sound ROM synthesised
 * in code (src/rom/buildrom.ts). No Alesis bytes.
 */
export function demoRom(): Uint8Array {
  if (!rom) {
    rom = buildRom(demoRomSpec());
    rom.set(demoV207Image(), APP_AT);
  }
  return rom;
}

/**
 * Where a stream to the unit goes: the real port's MIDIOutput (timestamped sends), or the Demo unit, which takes
 * each message at its timestamp. Like Chrome's MIDIOutput, it has no clear(): what is scheduled still arrives.
 */
export function timedOutput(conn: Connection): TimedOutput {
  if (conn.sim) {
    const sim = conn.sim;
    return {
      send(data, ts) {
        const due = ts === undefined ? 0 : ts - performance.now();
        if (due <= 0) sim.send(data);
        else later(() => sim.send(data), due);
      },
    };
  }
  return (conn.port as WebMidiPort).timed();
}

/**
 * A small user-memory dump for the Demo unit's SEND OUT MIDI: the factory Setup alone, as made in code (no patterns,
 * songs or Drum Sets), laid out as the unit's file system, so it restores as a real backup would.
 */
export function demoDump(): Uint8Array[] {
  return restoreMessages(allocate(new Map([[fileKey(SETUP, 0), setupFile(null)]])));
}

/** Forget the Demo units (the tests start each from its factory state). */
export function resetDemos(): void {
  sims.clear();
}

/** The parts of the page a firmware build can be offered (Firmware, the MIDI log and Help are always there). */
export type Feature = "panel" | "sounds" | "drumsets" | "backup";

export interface Build {
  /** What the monitor's ping answers: [version, signature]. */
  ver: number;
  sig: number;
  /** Its name in words, as the unit shows it at start-up (SYSTEM SETUP held). */
  name: string;
  /** What the page offers on it. */
  offers: ReadonlySet<Feature>;
}

/**
 * The firmware builds the page knows, by the monitor's ping answer. V2.07 answers only its version and signature
 * (no list of what it can do), so this table says what each build has. An answer that is not here is an unknown
 * build: the page says so and doesn't guess (claim `build.table`).
 */
export const KNOWN_BUILDS: readonly Build[] = [
  { ver: 0x01, sig: 0x4d, name: "V2.07", offers: new Set<Feature>(["panel", "sounds", "drumsets", "backup"]) },
];

/** The known build that answered so, or null (an unknown build). */
export function buildOf(s: { ver: number; sig: number }): Build | null {
  return KNOWN_BUILDS.find((b) => b.ver === s.ver && b.sig === s.sig) ?? null;
}
