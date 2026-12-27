/**
 * vectors/dump.json: jtx-remote's dump_rom against its simulator (pieces, the stub loaded when it is not there, the
 * unit's hash of each sector, re-reads of a garbled sector, giving up, resume from a .part, SHA256SUMS). The TS
 * dumpRom against the TS sim must send and receive the same frames (the SHA-256 of the whole transcript), say the
 * same log lines (all but the per-piece rate lines) and leave the same files.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SR18 } from "../src/core/monitor";
import { toHex } from "../src/core/wire";
import { MemoryStore } from "../src/rom/dumpstore";
import { DumpError, DumpPaused, dumpRom } from "../src/rom/dumprom";
import { SimSR18 } from "../src/sim/sim";
import { loadWriter } from "../src/write/stub";
import { driver, pattern, vector } from "./helpers";

const cases = vector<any[]>("dump.json");

function ramp(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 7 + (i >> 12)) & 0xff;
  return out;
}

function makeFile(spec: any, nor: Uint8Array): Uint8Array {
  const data = spec.ramp ? nor.slice(spec.ramp[0], spec.ramp[1]) : pattern(spec.pattern);
  for (const [off, x] of spec.flip ?? []) data[off] = (data[off] as number) ^ x;
  return data;
}

function digest(tr: [string, Uint8Array][]): string {
  const h = createHash("sha256");
  for (const [w, m] of tr) h.update(`${w} ${toHex(m)}\n`);
  return h.digest("hex");
}

function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

describe("dumpRom matches jtx-remote (vectors/dump.json)", () => {
  for (const c of cases) {
    it(`${c.name}: ${c.about}`, async () => {
      const nor = ramp(c.nor);
      const sim = new SimSR18({ record: true });
      sim.writeNor(0, nor);
      const d = driver(sim, { now: () => sim.clock.t * 1000 });
      const store = new MemoryStore("t");
      for (const run of c.runs) {
        if (run.load_writer) await loadWriter(d);
        if (run.power_cycle) sim.powerCycle();
        for (const [name, spec] of Object.entries(run.files ?? {})) await store.put(name, makeFile(spec, nor));
        for (const g of run.garbles ?? []) sim.garble(g);
        const at = sim.transcript.length;
        const logs: string[] = [];
        let error: string | null = null;
        try {
          await dumpRom(d, store, { banks: run.banks, log: (l) => logs.push(l), bankBytes: c.bank_bytes ?? undefined });
        } catch (e) {
          if (!(e instanceof DumpError)) throw e;
          error = e.message;
        }
        const tr = sim.transcript.slice(at);
        expect(error).toBe(run.error);
        expect(tr.slice(0, 40).map(([w, m]) => [w, toHex(m)])).toEqual(run.head);
        expect(tr.length).toBe(run.frames);
        expect(digest(tr)).toBe(run.digest);
        expect(logs.filter((l) => !l.includes("KB/s"))).toEqual(run.logs);
        const files: Record<string, any> = {};
        for (const name of await store.list()) {
          const b = await store.read(name);
          files[name] = { size: b.length, sha256: sha(b) };
          if (name === "SHA256SUMS") files[name].text = new TextDecoder().decode(b);
        }
        expect(files).toEqual(run.files_after);
        expect(sim.bank).toBe(run.bank);
        expect(sim.violations.length).toBe(run.violations);
        expect(sim.garbles.length).toBe(run.garbles_left);
      }
    });
  }
});

describe("dumpRom on the page's terms", () => {
  it("pauses before a piece, latches bank 0, and carries on to the same bytes", async () => {
    const nor = ramp(0x200000);
    const sim = new SimSR18();
    sim.writeNor(0, nor);
    const d = driver(sim, { now: () => sim.clock.t * 1000 });
    const store = new MemoryStore("t");
    let pieces = 0;
    await expect(
      dumpRom(d, store, { banks: [1], bankBytes: 0x40000, progress: (p) => void (p.event.kind === "piece" && pieces++), shouldStop: () => pieces >= 3 }),
    ).rejects.toBeInstanceOf(DumpPaused);
    expect(await store.size("bank_01.part")).toBe(3 * 0x4000);
    expect(sim.bank).toBe(0);
    await dumpRom(d, store, { banks: [1], bankBytes: 0x40000 });
    expect(toHex(await store.read("bank_01.bin"))).toBe(toHex(nor.subarray(0x100000, 0x140000)));
  });

  it("compares with an earlier dump, piece by piece, in the log", async () => {
    const nor = ramp(0x200000);
    const sim = new SimSR18();
    sim.writeNor(0, nor);
    const d = driver(sim, { now: () => sim.clock.t * 1000 });
    const ref = new MemoryStore("ref");
    const bad = nor.slice(0x100000, 0x140000);
    bad[0x4001] = (bad[0x4001] as number) ^ 1;
    await ref.put("bank_01.bin", bad);
    const logs: string[] = [];
    await dumpRom(d, new MemoryStore("t"), { banks: [1], bankBytes: 0x40000, compare: ref, log: (l) => logs.push(l) });
    const said = logs.filter((l) => l.includes("the dump"));
    expect(said.length).toBe(16);
    expect(said.filter((l) => l.includes("DIFFERS")).length).toBe(1);
  });
});
