/** The page's model on a simulated unit at the end of a cable (cable.ts), for the tests of what lies below the views. */
import { Model } from "../src/model";
import { demoRom } from "../src/demo";
import { MemoryStores, type Stores } from "../src/rom/dumpstore";
import type { FilesPlace } from "../src/jobs/backup";
import type { SimOptions } from "../src/sim/sim";
import { Cable, finished, until } from "./cable";

/** A browser that has Web MIDI, one small storage and one set of locks for all of its tabs. */
export function browser(): Map<string, string> {
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }, configurable: true });
  Object.defineProperty(navigator, "requestMIDIAccess", { value: () => undefined, configurable: true });
  Object.defineProperty(globalThis, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "locks", { value: locks(), configurable: true });
  return m;
}
/** The browser's locks, as every tab of one address sees them. */
function locks() {
  const held = new Map<string, true>(), waiting: { name: string; go(): void }[] = [];
  const free = (name: string) => { held.delete(name); const i = waiting.findIndex((w) => w.name === name); if (i >= 0) waiting.splice(i, 1)[0]!.go(); };
  const request = (name: string, a: unknown, b?: unknown) => {
    const o = (b ? a : {}) as { ifAvailable?: boolean; signal?: AbortSignal }, fn = (b ?? a) as (l: unknown) => Promise<unknown>;
    return new Promise((ok, no) => {
      const go = () => { held.set(name, true); Promise.resolve(fn({ name })).then(ok, no).finally(() => free(name)); };
      if (!held.has(name)) return go();
      if (o.ifAvailable) return void Promise.resolve(fn(null)).then(ok, no);
      const w = { name, go };
      waiting.push(w);
      o.signal?.addEventListener("abort", () => { const i = waiting.indexOf(w); if (i >= 0) (waiting.splice(i, 1), no(o.signal!.reason)); });
    });
  };
  const query = async () => ({ held: [...held.keys()].map((name) => ({ name, mode: "exclusive" })) });
  return { request, query };
}
export function cable(o: SimOptions = {}): Cable {
  const c = new Cable(o);
  c.sim.writeNor(0, demoRom());
  c.sim.powerCycle();
  return c;
}
export async function page(c: Cable, stores: Stores = new MemoryStores()): Promise<Model> {
  const m = new Model({ midi: async () => c.access as never, stores });
  await finished(m.connect());
  await m.link.ports!.choose("input", "in1");
  await m.link.ports!.choose("output", "out1");
  return m;
}
export async function answered(c: Cable, stores?: Stores): Promise<Model> {
  const m = await page(c, stores);
  await until(() => !!m.face, "the first reading");
  return m;
}
export const PING = "f000000e2d0800f7";
/** The backup's files under a name, with no unit connected. */
export const files = (stores: Stores, label: string, o: Partial<FilesPlace> = {}): FilesPlace => ({ stores, label, holdsFiles: false, holds: null, keepFiles: () => () => undefined, ...o });
