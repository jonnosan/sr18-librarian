import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { resetTimers } from "jtx-panel-kit/core/timer";
import { type Outcome, type TimedPlan, type Watch, sendTimed } from "jtx-panel-kit/install/send";
import { SR18, type SR18Options } from "../src/core/monitor";
import { RecvLine, type RecvPort } from "../src/sim/line";

const HERE = dirname(fileURLToPath(import.meta.url));

export function vector<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(HERE, "..", "vectors", name), "utf8")) as T;
}

/** The generator's deterministic test bytes. */
export function pattern(spec: { n: number; mul: number; add: number }): Uint8Array {
  const out = new Uint8Array(spec.n);
  for (let i = 0; i < spec.n; i++) out[i] = (i * spec.mul + spec.add) & 0xff;
  return out;
}

/** The driver over a port that is read message by message (the simulator, a scripted one): what jtx-remote's transcripts are replayed with. */
export function driver(port: RecvPort, o: SR18Options & { now?: () => number; signal?: AbortSignal } = {}): SR18 {
  const { now, signal, ...rest } = o;
  return new SR18(new RecvLine(port, now, signal), rest);
}

/** Send a file as the page does (`sendTimed`), on a pretend clock that each wait moves on: what went out, when (ms), and how it ended. */
export async function streamed(to: { send(m: Uint8Array): void; lost?(): string | null }, syx: Uint8Array, plan: TimedPlan, o: Watch & { late?(n: number): number } = {}): Promise<{ end: Outcome; at: number[]; slept: number }> {
  let t = 0, n = 0;
  const at: number[] = [], { late, ...watch } = o;
  const clock = {
    onmessage: null as ((e: { data: unknown }) => void) | null, onerror: null,
    postMessage({ id, ms }: { id: number; ms?: number }) {
      if (ms === undefined) return;
      t += ms + (late?.(n++) ?? 0);
      queueMicrotask(() => clock.onmessage?.({ data: id }));
    },
  };
  resetTimers(() => clock);
  try {
    const end = await sendTimed({ lost: () => to.lost?.() ?? null, send: (m) => (at.push(t), to.send(m)) }, syx, plan, watch);
    return { end, at, slept: t };
  } finally {
    resetTimers();
  }
}
