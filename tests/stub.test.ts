/**
 * vectors/stub.json: jtx-remote's load_writer, ensure_writer, op, nor_hash and ram_hash against its simulator,
 * frame by frame; here the TS ports against the TS sim must give the same frames, d0s and latch.
 */
import { describe, expect, it } from "vitest";
import { SR18 } from "../src/core/monitor";
import { fromHex, toHex } from "../src/core/wire";
import { SimSR18 } from "../src/sim/sim";
import { SimNotModelled } from "../src/sim/stub";
import { hash16 } from "../src/write/hash";
import {
  FLASHWRITE,
  FW_CODE,
  OP_ERASE,
  OP_PROGRAM_BUF,
  OP_SF_WRITE,
  ensureWriter,
  loadWriter,
  norHash,
  op,
  ramHash,
} from "../src/write/stub";
import { pattern, vector } from "./helpers";

const v = vector("stub.json");

function setup() {
  const sim = new SimSR18({ record: true });
  sim.writeNor(0x80000, pattern({ n: 0x20000, mul: 37, add: 11 }));
  sim.writeNor(0x1fe0000, pattern({ n: 0x8000, mul: 251, add: 3 }));
  const d = new SR18(sim, { now: () => sim.clock.t * 1000 });
  return { sim, d };
}

describe("the stub's ops match jtx-remote (vectors/stub.json)", () => {
  it("FLASHWRITE is the Python's", () => {
    expect(toHex(FLASHWRITE)).toBe(v.flashwrite);
  });

  it("every step: the same frames, d0 and latch", async () => {
    const { sim, d } = setup();
    for (const st of v.steps) {
      const at = sim.transcript.length;
      const a = st.args;
      let result: unknown = null;
      switch (st.op) {
        case "ensure_writer":
          await ensureWriter(d);
          break;
        case "power_cycle":
          sim.powerCycle();
          break;
        case "load_writer":
          await loadWriter(d);
          break;
        case "op":
          result = await op(d, a[0], a[1], a[2], a[3], a[0] === 5 ? 5000 : undefined);
          break;
        case "nor_hash":
          result = await norHash(d, a[0], a[1]);
          break;
        case "ram_hash":
          result = await ramHash(d, a[0], a[1]);
          break;
        case "poke":
          await d.poke(a[0], fromHex(a[1]));
          break;
        case "peek":
          result = toHex(await d.peek(a[0], a[1]));
          break;
        default:
          throw new Error(st.op);
      }
      expect(result, st.op).toEqual(st.result);
      expect(sim.transcript.slice(at).map(([w, m]) => [w, toHex(m)]), st.op).toEqual(st.frames);
      expect(sim.bank).toBe(st.bank);
    }
    expect(sim.violations.length).toBe(v.violations);
  });

  it("the sim's hashes are hash16 of the bytes", async () => {
    const { d } = setup();
    await loadWriter(d);
    expect(await norHash(d, 0x80000)).toBe(v.hashes.nor_80000);
    expect(await norHash(d, 0x1fe0000, 0x8000)).toBe(v.hashes.nor_1fe0000);
    expect(hash16(pattern({ n: 0x8000, mul: 251, add: 3 }))).toBe(v.hashes.nor_1fe0000);
  });

  it("op restores the reply timeout after a call with its own", async () => {
    const { d } = setup();
    await loadWriter(d);
    d.replyTimeoutMs = 700;
    await op(d, 0x7f, 0, 0, 0, 9000);
    expect(d.replyTimeoutMs).toBe(700);
  });

  it("the writes are not in the Demo unit yet, and refused below the sound ROM", async () => {
    const { sim, d } = setup();
    await loadWriter(d);
    await expect(op(d, OP_ERASE, 0x80000)).rejects.toBeInstanceOf(SimNotModelled);
    await expect(op(d, OP_SF_WRITE, 0)).rejects.toBeInstanceOf(SimNotModelled);
    const lax = new SimSR18({ strict: false });
    const d2 = new SR18(lax, { now: () => lax.clock.t * 1000 });
    await loadWriter(d2);
    expect(await op(d2, OP_PROGRAM_BUF, 0x1000)).toBe(0);
    expect(lax.violations[0]).toContain("below the sound ROM");
    expect(sim.ram[FW_CODE]).toBe(FLASHWRITE[0]);
  });
});
