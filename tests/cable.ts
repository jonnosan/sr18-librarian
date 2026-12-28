/**
 * A simulated SR-18 at the end of a MIDI cable, on a pretend clock: each message takes its time on the line both ways,
 * and an answer can be lost, or come late. The browser's Web MIDI as either page sees it. Nothing here opens a port.
 */
import { vi } from "vitest";
import { SimSR18, type SimOptions } from "../src/sim/sim";
import { toHex, v7 } from "../src/core/wire";
import { BLINK, LEDS, LED_COUNT, WORDS } from "../src/write/display";
import { RUNNING as RUNNING_FLAG } from "../src/write/stub";

const MS = (bytes: number) => (bytes * 10_000) / 31_250;
/** What the unit takes to answer, as measured: a few milliseconds. */
const THINKS = 3;
/** A late answer holds up all that come after it: a cable keeps its order. Later than the page waits, sooner than it gives up on its next question. */
export const LATE = 1500;

/** A question of the panel's regular reading, or a ping, or its answer: by its head, address and length. */
const HEAD = "f000000e2d08";
const REGULAR = ([[WORDS, 32], [BLINK, 4], [LEDS, LED_COUNT], [RUNNING_FLAG, 1]] as const).map(([a, n]) => toHex([...v7(a, 5), ...v7(n, 2)]));
export const isRegular = (hex: string): boolean =>
  hex.startsWith(HEAD) && (["00", "40"].includes(hex.slice(12, 14)) || (["01", "41"].includes(hex.slice(12, 14)) && REGULAR.includes(hex.slice(14, 28))));

export type Fault = "lost" | "late";
export class Cable {
  readonly sim: SimSR18;
  /** what was handed to the browser, and when it goes out (ms) */
  sent: { t: number; hex: string }[] = [];
  /** answers so far since `mark`, and what happens to some of them */
  answers = 0;
  faults = new Map<number, Fault>();
  private toUnit = 0;
  private fromUnit = 0;
  private readonly ears = new Set<(e: { data: Uint8Array }) => void>();
  private readonly watchers = new Set<(e: unknown) => void>();
  private there = true;

  constructor(o: SimOptions = {}) {
    this.sim = new SimSR18({ strict: false, realtime: true, os: "auto", ...o });
    this.sim.listen((m) => this.answer(m));
  }
  /** Count and record from here. */
  mark(faults: Record<number, Fault> = {}) {
    this.sent = [];
    this.answers = 0;
    this.faults = new Map(Object.entries(faults).map(([k, v]) => [Number(k), v]));
  }
  /** Counts for `faults`: every answer, or (`jobs`) only those that are no regular reading of the panel, and no ping's. */
  counts: "all" | "jobs" = "all";
  private answer(m: Uint8Array) {
    const fault = this.counts === "jobs" && isRegular(toHex(m)) ? undefined : this.faults.get(this.answers++);
    if (fault === "lost") return;
    this.fromUnit = Math.max(performance.now() + THINKS, this.fromUnit) + MS(m.length) + (fault === "late" ? LATE : 0);
    setTimeout(() => this.there && this.ears.forEach((f) => f({ data: m })), this.fromUnit - performance.now());
  }
  private take(d: ArrayLike<number>, at?: number) {
    const m = Uint8Array.from(d), t = Math.max(at ?? 0, performance.now());
    this.sent.push({ t, hex: toHex(m) });
    this.toUnit = Math.max(t, this.toUnit) + MS(m.length);
    setTimeout(() => {
      if (!this.there) return;
      this.sim.send(m);
      this.sim.drain();
    }, this.toUnit - performance.now());
  }

  // ---- Web MIDI, for `requestMIDIAccess`
  private readonly input = {
    id: "in1", name: "Interface", state: "connected", connection: "open", open: async () => undefined,
    addEventListener: (_t: string, f: (e: { data: Uint8Array }) => void) => void this.ears.add(f),
    removeEventListener: (_t: string, f: (e: { data: Uint8Array }) => void) => void this.ears.delete(f),
  };
  private readonly output = {
    id: "out1", name: "Interface", state: "connected", connection: "open", open: async () => undefined,
    send: (d: ArrayLike<number>, at?: number) => this.take(d, at),
  };
  readonly access = {
    inputs: new Map([["in1", this.input]]),
    outputs: new Map([["out1", this.output]]),
    onstatechange: null as ((e: unknown) => void) | null,
    addEventListener: (_t: string, f: (e: unknown) => void) => void this.watchers.add(f),
    removeEventListener: (_t: string, f: (e: unknown) => void) => void this.watchers.delete(f),
  };
  private told() {
    this.access.onstatechange?.({});
    for (const f of this.watchers) f({});
  }
  unplug() {
    this.there = false;
    this.access.inputs.delete("in1");
    this.access.outputs.delete("out1");
    this.told();
  }
  plug() {
    this.there = true;
    this.access.inputs.set("in1", this.input);
    this.access.outputs.set("out1", this.output);
    this.told();
  }
}

const tick = setImmediate;
/** Real work (sums, files) gets its turn, the pretend clock stands still. */
export const breath = () => new Promise<void>((r) => tick(r));
export function pretendTime() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"], now: new Date(2026, 11, 28, 12) });
}
/** The clock goes on, from timer to timer, until `done`. */
export async function until(done: () => boolean, what: string | (() => string) = "", most = 4_000_000): Promise<void> {
  const began = process.hrtime.bigint();
  for (let i = 0; !done(); i++) {
    // steps of the pretend clock say nothing of the real work (sums of whole images) that is still going on: a slow machine gets its time
    if (i > most && process.hrtime.bigint() - began > 45_000_000_000n) throw new Error(`it never came: ${typeof what === "string" ? what : what()}`);
    await vi.advanceTimersToNextTimerAsync();
    if (i % 16 === 0 || vi.getTimerCount() === 0) await breath();
  }
}
export async function pass(ms: number): Promise<void> {
  const end = performance.now() + ms;
  let over = false;
  setTimeout(() => (over = true), ms);
  await until(() => over || performance.now() >= end, `${ms} ms`);
}
export async function finished<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => (done = true));
  q.catch(() => undefined);
  await until(() => done);
  return q;
}
