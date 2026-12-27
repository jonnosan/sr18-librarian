/**
 * The writer's relocation (jtx-remote 1e66f1f): both stubs, their params, the staging buffer and the 0xFF page in the
 * free gap, nothing of ours in the app's data block (its menu jump tables froze the unit when v1 sat there). The sim
 * flags a poke into that block or its mirror; the page refuses one before a byte is sent, whatever `guard` says.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SR18, TransportRefused } from "../src/core/monitor";
import { POKE, frame, nibbles, v7 } from "../src/core/wire";
import { SimRuleBroken, SimSR18 } from "../src/sim/sim";
import * as W from "../src/write/stub";
import { driver, vector } from "./helpers";
import { unit } from "./writer-helpers";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const rawPoke = (a: number, data: number[]) => Uint8Array.from(frame(POKE, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));

describe("the writer's place in RAM", () => {
  it("the relocated stubs are the ones jtx-remote 1e66f1f builds", () => {
    expect(sha(W.FLASHWRITE)).toBe("2a087de1c0cb42799e6a710e613d76a6fe50a3c97a5018e457decd35a6d8c36f");
    expect(sha(W.FLASHWRITE_V2)).toBe("94ed5440434dc109706d5bd90fab6b9c50976b830ab138eec9fd261bfd2355bd");
    expect([W.FW_CODE, W.FW_PARAMS, W.FW_PARAMS_END]).toEqual([0x1fd000, 0x1fd400, 0x1fd410]);
    const m = vector("manifest.json").constants;
    expect([[...W.GAP], [...W.APP_DATA], [...W.APP_DATA_MIRROR]]).toEqual([m.GAP, m.APP_DATA, m.APP_DATA_MIRROR]);
  });

  it("both stubs load the params address the host pokes (P5.L, P5.H right after the prologue)", () => {
    const le = (x: number) => [x & 0xff, (x >>> 8) & 0xff];
    const want = [0x0d, 0xe1, ...le(W.FW_PARAMS & 0xffff), 0x4d, 0xe1, ...le(W.FW_PARAMS >>> 16)];
    for (const code of [W.FLASHWRITE, W.FLASHWRITE_V2]) {
      expect([...code.subarray(6, 14)]).toEqual(want);
      let n = 0;
      for (let i = 0; i + 1 < code.length; i++) if (code[i] === 0x0d && code[i + 1] === 0xe1) n++;
      expect(n).toBe(1); // the only P5.L = imm16
    }
  });

  it("stubs, params, buffer and 0xFF page: all in the gap, none overlapping, none in the app's data block", () => {
    const spans: Record<string, [number, number]> = {
      v1: [W.FW_CODE, W.FW_CODE + W.FLASHWRITE.length],
      params: [W.FW_PARAMS, W.FW_PARAMS_END],
      v2: [W.FW_CODE_V2, W.FW_CODE_V2 + W.FLASHWRITE_V2.length],
      buf: [W.BUF, W.BUF + W.STAGE],
      ff: [W.FF_PAGE_AT, W.FF_PAGE_AT + W.SF_PAGE],
    };
    for (const [k, [lo, hi]] of Object.entries(spans)) {
      expect(W.GAP[0] <= lo && hi <= W.GAP[1], k).toBe(true);
      expect(W.inAppData(lo, hi - lo), k).toBe(false);
      for (const [k2, [lo2, hi2]] of Object.entries(spans)) expect(k === k2 || hi <= lo2 || hi2 <= lo, `${k} ${k2}`).toBe(true);
    }
  });

  it("pokeImage keeps off the v1 stub and the params (and the v2 stub when v2 runs)", async () => {
    const { d } = unit(null);
    await W.loadWriter(d);
    for (const addr of [W.FW_CODE + 0x100, W.FW_PARAMS - 8, W.FW_PARAMS + 8]) {
      await expect(W.pokeImage(d, addr, new Uint8Array(32))).rejects.toThrow(/over the v1 stub or the params/);
    }
    await expect(W.pokeImage(d, W.FW_CODE, W.FLASHWRITE)).rejects.toThrow(/over the v1 stub/); // no exemption now
    await expect(W.pokeImage(d, W.FW_CODE_V2 - 16, new Uint8Array(32), null, W.V2)).rejects.toThrow(/over the v2 stub/);
    await expect(W.pokeImage(d, 0x425d00, new Uint8Array(32))).rejects.toThrow(/outside the staging gap/);
    expect(await W.pokeImage(d, W.BUF, new Uint8Array(32))).toBe(1);
  });
});

describe("the app's data block", () => {
  it("the sim: a poke there is a host error (strict throws; otherwise recorded, stored, answered)", () => {
    const strict = new SimSR18();
    expect(() => strict.send(rawPoke(0x425d3c, [0, 0, 0, 0]))).toThrow(SimRuleBroken);
    const sim = new SimSR18({ strict: false });
    sim.send(rawPoke(0x426000, new Array(16).fill(0)));
    expect(sim.violations.at(-1)).toMatch(/data block/);
    expect(sim.wedged).toBeNull();
    expect(sim.recv(0)).not.toBeNull(); // answered
    sim.send(rawPoke(0x625d3c, [0, 0, 0, 0])); // through the SDRAM mirror
    expect(sim.violations.length).toBe(2);
    sim.send(rawPoke(W.APP_DATA[1], [0, 0, 0, 0])); // just past it
    sim.send(rawPoke(W.APP_DATA[0] - 4, [0, 0, 0, 0])); // just before it
    expect(sim.violations.length).toBe(2);
  });

  it("the page refuses a poke there before sending it, guard or not", async () => {
    for (const guard of [true, false]) {
      const sim = new SimSR18({ record: true });
      const d = driver(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, guard });
      for (const [a, n] of [
        [0x425d3c, 4],
        [0x426000, 16],
        [W.APP_DATA[0] - 2, 4],
        [W.APP_DATA[1] - 1, 1],
        [0x625d3c, 4],
      ] as const) {
        await expect(d.poke(a, new Uint8Array(n))).rejects.toThrow(TransportRefused);
      }
      expect(sim.transcript.length).toBe(0);
      expect(sim.violations).toEqual([]);
      // just past the block: only the guard's allow-list refuses it
      if (guard) await expect(d.poke(W.APP_DATA[1], [1])).rejects.toThrow(/outside what this page writes/);
      else await d.poke(W.APP_DATA[1], [1]);
    }
  });
});
