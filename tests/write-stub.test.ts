/**
 * vectors/write_stub.json: each op of both stubs against jtx-remote's simulator, frame by frame (loads, NOR erase,
 * program, copy and hash, the v2 refusals and error codes, the serial flash, firmware calls, peekSector, pokeImage
 * and their refusals). The TS ports against the TS sim must give the same frames, results, errors and latch.
 */
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { fromHex, toHex } from "../src/core/wire";
import * as W from "../src/write/stub";
import { pattern, vector } from "./helpers";
import { norSha, sha, stubOf, unit } from "./writer-helpers";

const v = vector("write_stub.json");

describe("both stubs' ops match jtx-remote (vectors/write_stub.json)", () => {
  it("FLASHWRITE_V2 and the v2 constants are the Python's", () => {
    const c = v.constants;
    expect(toHex(W.FLASHWRITE_V2)).toBe(c.FLASHWRITE_V2);
    const m = vector("manifest.json").constants;
    expect(W.FLASHWRITE_V2.length).toBe(m.FLASHWRITE_V2_len);
    expect(createHash("sha256").update(W.FLASHWRITE_V2).digest("hex")).toBe(m.FLASHWRITE_V2_sha256);
    const ts: Record<string, unknown> = {
      FW_CODE_V2: W.FW_CODE_V2, V2_SIG: W.V2_SIG, E_RANGE: W.E_RANGE, E_ALIGN: W.E_ALIGN, E_TIMEOUT: W.E_TIMEOUT,
      E_BUSY: W.E_BUSY, E_OP: W.E_OP, OP_NOR_HASH: W.OP_NOR_HASH, OP_VERSION: W.OP_VERSION, FF_PAGE_AT: W.FF_PAGE_AT,
      SF_PAGE: W.SF_PAGE, FILL: W.FILL, NOR_END: W.NOR_END, TOC_SECTOR: W.TOC_SECTOR, BROADCAST: W.BROADCAST,
      KEY_DOWN: W.KEY_DOWN, KEY_UP: W.KEY_UP, START: W.START, STOP: W.STOP, CONTINUE: W.CONTINUE, LOCATE: W.LOCATE,
      KEYS: { ...W.KEYS },
    };
    for (const [k, x] of Object.entries(ts)) expect(x, k).toEqual(c[k]);
    expect(Object.fromEntries([...W.V2_ERRORS].map(([k, x]) => [String(k), x]))).toEqual(c.V2_ERRORS);
    for (const k of ["FW_CODE_V2", "V2_SIG", "OP_NOR_HASH", "OP_VERSION", "FF_PAGE_AT", "NOR_END"]) expect((W as any)[k], k).toBe(m[k]);
  });

  it("every step: the same frames, result or error, latch and transport state", async () => {
    const { sim, d } = unit(null, {}, 1000);
    sim.writeNor(0x100000, pattern({ n: 0x40000, mul: 37, add: 11 }));
    sim.writeNor(0x5a0000, pattern({ n: 0x20000, mul: 13, add: 5 }));
    sim.sf.set(pattern({ n: 0x2000, mul: 7, add: 3 }));
    for (const st of v.steps) {
      const at = sim.transcript.length;
      const a = st.args;
      const stub = typeof a[0] === "string" ? stubOf(a[0]) : W.V1;
      let result: unknown = null;
      let error: string | null = null;
      let message: string | null = null;
      try {
        switch (st.op) {
          case "load_writer":
            await W.loadWriter(d, stub);
            break;
          case "select_bank":
            await d.selectBank(a[0]);
            break;
          case "op":
            result = await W.op(d, a[1], a[2], a[3], a[4], undefined, stub); // a reply timeout changes no frame
            break;
          case "peek":
            result = toHex(await d.peek(a[0], a[1]));
            break;
          case "poke":
            await d.poke(a[0], fromHex(a[1]));
            break;
          case "nor_hash":
            result = await W.norHash(d, a[1], a[2], stub);
            break;
          case "ram_hash":
            result = await W.ramHash(d, a[1], a[2], stub);
            break;
          case "peek_sector":
            result = toHex(await W.peekSector(d, a[1], a[2], stub));
            break;
          case "poke_image":
            result = await W.pokeImage(d, a[1], fromHex(a[2]), a[3] === null ? null : fromHex(a[3]), stub);
            break;
          default:
            throw new Error(st.op);
        }
      } catch (e) {
        if (!(e instanceof W.WriteError)) throw e;
        error = e.name;
        message = e.message;
      }
      const label = `${st.op} ${JSON.stringify(a).slice(0, 60)}`;
      if (st.error) {
        expect(error, label).toBe(st.error);
        expect(message, label).toBe(st.message);
      } else {
        expect(error, label).toBeNull();
        expect(result, label).toEqual(st.result ?? null);
      }
      expect(sim.transcript.slice(at).map(([w, m]) => [w, toHex(m)]), label).toEqual(st.frames);
      expect(sim.bank, label).toBe(st.bank);
      expect(sim.running(), label).toBe(st.running);
      applyHooks(sim, v.steps.indexOf(st));
    }
    expect(v.steps.length).toBeGreaterThan(50);
    expect(sim.violations.length).toBe(v.violations);
    expect(sim.fnCalls).toEqual(v.fn_calls);
    expect(norSha(sim)).toBe(v.nor_sha256);
    expect(sha(sim.sf)).toBe(v.sf_sha256);
  });
});

/** The vector script's state changes between steps (dma_stuck, shadow_bank, a power cycle), by step index. */
function applyHooks(sim: any, i: number): void {
  const steps = v.steps;
  const next = steps[i + 1];
  const isNorHash = (s: any) => s && s.op === "op" && s.args[0] === "v2" && s.args[1] === W.OP_NOR_HASH && s.args[2] === 0x5a0000 && s.args[4] === 0x80;
  // after the two host refusals of nor_hash (the last refusal before the dma_stuck erase): dma_stuck on
  if (next && next.op === "op" && next.args[0] === "v2" && next.args[1] === W.OP_ERASE && next.args[2] === 0x5a0000 && next.result === W.E_BUSY) sim.dmaStuck = true;
  // after the E_BUSY hash: dma_stuck off, shadow bank 3
  if (isNorHash(steps[i]) && steps[i].result === W.E_BUSY) {
    sim.dmaStuck = false;
    sim.shadowBank = 3;
  }
  // after the shadow-bank hash: shadow 0, power cycle
  if (isNorHash(steps[i]) && steps[i].bank === 3) {
    sim.shadowBank = 0;
    sim.powerCycle();
  }
}
