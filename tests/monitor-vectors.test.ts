/**
 * vectors/monitor.json: jtx-remote's SR18 driver run against jtx-remote's simulator, frame by frame. Each case is
 * checked three ways:
 *   1. the TS SR18 against the TS sim: same results, same transcript, same end state;
 *   2. the TS sim alone, fed the Python's requests: the same replies (the sim checked without the driver);
 *   3. the TS SR18 against a port that plays the Python transcript back: the same requests (the driver checked
 *      without the sim).
 */
import { describe, expect, it } from "vitest";
import { MonitorRefused, SR18, SR18Error } from "../src/core/monitor";
import type { RecvPort as Port } from "../src/sim/line";
import type { Bytes } from "../src/core/wire";
import { fromHex, toHex } from "../src/core/wire";
import { SimSR18, type SimOptions } from "../src/sim/sim";
import { driver, pattern, vector } from "./helpers";

interface Step {
  op: string;
  args: any[];
  result?: any;
  error?: string;
  refused_op?: number | null;
}
interface Case {
  name: string;
  sim: any;
  steps: Step[];
  transcript: ["in" | "out", string][];
  after: { bank: number; violations: number; wedged: boolean; clock: number | null };
}

const cases = vector<Case[]>("monitor.json");

function makeSim(o: any): SimSR18 {
  const opts: SimOptions = {
    os: o.os ?? "V2.07",
    thru: o.thru ?? false,
    duplicate: o.duplicate ?? false,
    strict: o.strict ?? true,
    record: true,
    refuse: o.refuse,
    pingPayload: o.ping_payload ?? null,
    product: o.product ?? "sr18",
  };
  const sim = new SimSR18(opts);
  for (const [at, b] of o.ram ?? []) sim.ram[at] = b;
  for (const [at, spec] of o.nor ?? []) sim.writeNor(at, pattern(spec));
  for (const [t, d0] of Object.entries(o.calls ?? {})) sim.calls.set(Number(t), d0 as number);
  return sim;
}

async function runStep(d: SR18, st: Step): Promise<{ result?: any; error?: string; refused_op?: number | null }> {
  try {
    const a = st.args;
    switch (st.op) {
      case "ping_state": {
        const s = await d.pingState(a.length ? a[0] * 1000 : undefined);
        if (s.state === "ok") return { result: ["ok", [s.ver, s.sig]] };
        if (s.state === "error") return { result: ["error", s.op] };
        return { result: ["silent", null] };
      }
      case "version":
        return { result: await d.version(a.length ? a[0] * 1000 : undefined) };
      case "peek":
        return { result: toHex(await d.peek(a[0], a[1])) };
      case "poke":
        await d.poke(a[0], fromHex(a[1]));
        return { result: null };
      case "call":
        return { result: await d.call(a[0]) };
      case "select_bank":
        await d.selectBank(a[0]);
        return { result: null };
      case "read_flash":
        return { result: toHex(await d.readFlash(a[0], a[1])) };
      case "identify":
        return { result: { ...(await d.identify()) } };
    }
    throw new Error(`unknown step ${st.op}`);
  } catch (e) {
    if (e instanceof MonitorRefused) return { error: "MonitorRefused", refused_op: e.op };
    if (e instanceof SR18Error) return { error: "SR18Error" };
    throw e;
  }
}

function expectStep(got: { result?: any; error?: string; refused_op?: number | null }, st: Step): void {
  if (st.error) {
    expect(got.error).toBe(st.error);
    if (st.error === "MonitorRefused") expect(got.refused_op).toBe(st.refused_op);
  } else {
    expect(got.error).toBeUndefined();
    expect(got.result).toEqual(st.result);
  }
}

/** A port that expects the Python's requests in order and answers with the Python's replies. */
class ScriptPort implements Port {
  readonly label = "script";
  t = 0; // ms
  private pos = 0;
  private q: Bytes[] = [];
  constructor(private readonly script: ["in" | "out", string][]) {}
  send(msg: ArrayLike<number>): void {
    const next = this.script[this.pos];
    if (!next || next[0] !== "in") throw new Error(`unexpected request ${toHex(msg)} at ${this.pos}`);
    expect(toHex(msg)).toBe(next[1]);
    this.pos++;
    while (this.script[this.pos]?.[0] === "out") this.q.push(fromHex(this.script[this.pos++]![1]));
  }
  async recv(ms: number): Promise<Bytes | null> {
    const m = this.q.shift();
    if (m) return m;
    this.t += ms;
    return null;
  }
  drain(): void {
    this.q.length = 0;
  }
  listen(): () => void {
    return () => {};
  }
  close(): void {}
  done(): boolean {
    return this.pos === this.script.length;
  }
}

describe("SR18 + sim match jtx-remote (vectors/monitor.json)", () => {
  for (const c of cases) {
    it(`${c.name}: driver and sim together`, async () => {
      const sim = makeSim(c.sim);
      const d = driver(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: (c.sim.reply_timeout ?? 1) * 1000 });
      for (const st of c.steps) expectStep(await runStep(d, st), st);
      expect(sim.transcript.map(([w, m]) => [w, toHex(m)])).toEqual(c.transcript);
      expect(sim.bank).toBe(c.after.bank);
      expect(sim.violations.length).toBe(c.after.violations);
      expect(sim.wedged !== null).toBe(c.after.wedged);
      if (c.after.clock !== null) expect(sim.clock.t).toBeCloseTo(c.after.clock, 9);
    });

    it(`${c.name}: sim alone answers the Python's requests`, () => {
      const sim = makeSim(c.sim);
      for (const [way, m] of c.transcript) if (way === "in") sim.send(fromHex(m));
      expect(sim.transcript.map(([w, m]) => [w, toHex(m)])).toEqual(c.transcript);
    });

    it(`${c.name}: driver alone sends the Python's requests`, async () => {
      const port = new ScriptPort(c.transcript);
      const d = driver(port, { now: () => port.t, replyTimeoutMs: (c.sim.reply_timeout ?? 1) * 1000 });
      for (const st of c.steps) expectStep(await runStep(d, st), st);
      expect(port.done()).toBe(true);
    });
  }
});

describe("sim alone matches jtx-remote (vectors/sim_raw.json)", () => {
  const raw = vector<any[]>("sim_raw.json");
  for (const c of raw) {
    it(c.name, async () => {
      const sim = new SimSR18({
        os: c.sim.os ?? "V2.07",
        strict: c.sim.strict ?? true,
        thru: c.sim.thru ?? false,
        duplicate: c.sim.duplicate ?? false,
        record: true,
        product: c.sim.product ?? "sr18",
      });
      for (const st of c.steps) {
        sim.send(fromHex(st.in));
        const got: string[] = [];
        for (let m = await sim.recv(0); m; m = await sim.recv(0)) got.push(toHex(m));
        expect(got).toEqual(st.out);
        expect(sim.bank).toBe(st.bank);
        expect(sim.wedged !== null).toBe(st.wedged);
        expect(sim.violations.length).toBe(st.violations);
        expect(sim.pokesSinceCall).toBe(st.pokes_since_call);
      }
      expect(sim.clock.t).toBeCloseTo(c.clock, 9);
    });
  }
});
