/**
 * Checking a firmware update landed whole (`verifyApp`: the app's NOR hashed on the unit a 128 KB piece at a time,
 * read only) on the simulator, with the Demo unit's made-up firmware (no Alesis bytes). The hole is the one seen on a
 * unit on 25 Dec 2026: the boot loader misjudged the erase at 0x40000, skipped the rest of block 682 and left NOR
 * 0x40000-0x4003F blank (the sim's `misjudgeErase` hook). The frames themselves are checked against jtx-remote in
 * tests/loader-sim.test.ts (vectors/loader_sim.json, steps "verify_v207").
 */
import { describe, expect, it } from "vitest";
import { SR18 } from "../src/core/monitor";
import { streamUpdate } from "../src/loader/download";
import { UNCHECKED_EDITS, applyEdits, demoStockFile, demoV207Image, updateImage } from "../src/loader/firmware";
import { SimSR18, APP_AT } from "../src/sim/sim";
import { hash16 } from "../src/write/hash";
import { BANK, OP_ERASE, OP_PROGRAM_BUF, V1, V2, WriteError, verifyApp } from "../src/write/stub";

const APP_LEN = 1706 * 192 + 80;

async function flashed(syx: Uint8Array, misjudge: number[] = []) {
  const sim = new SimSR18({ os: "auto", record: true, misjudgeErase: misjudge });
  sim.powerCycle("REC");
  const output = { send: (d: number[] | Uint8Array) => sim.send(d) };
  await streamUpdate(output, syx, {
    now: () => sim.clock.t * 1000,
    wait: async (ms: number) => sim.clock.advance(ms / 1000),
  });
  const failures = sim.eraseFailures;
  expect(sim.downloadState).toBe("ready");
  sim.powerCycle();
  const d = new SR18(sim, { replyTimeoutMs: 200, now: () => sim.clock.t * 1000 });
  return { sim, d, failures };
}

describe("verifyApp", () => {
  it("a check that could not run (the stub's E_BUSY: the sample DMA never stopped) is not called a bad flash", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const image = updateImage(syx);
    const { sim, d } = await flashed(syx);
    sim.dmaStuck = true;
    await expect(verifyApp(d, image)).rejects.toThrow(/the check did not run/);
    sim.dmaStuck = false;
    expect(await verifyApp(d, image)).toEqual([]);
  });

  it("a whole V2.07 send verifies: three pieces, 0x20000+0x20000, 0x40000+0x20000, 0x60000+0xFFD0", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const image = updateImage(syx);
    expect(image).toEqual(demoV207Image());
    const { sim, d, failures } = await flashed(syx);
    expect(failures).toBe(0);
    expect(sim.nor.read(APP_AT, APP_LEN)).toEqual(image);
    const before = sim.opCounts.get(OP_ERASE) ?? 0;
    expect(await verifyApp(d, image)).toEqual([]);
    // read only: nothing erased or programmed, nothing broken
    expect(sim.opCounts.get(OP_ERASE) ?? 0).toBe(before);
    expect(sim.opCounts.get(OP_PROGRAM_BUF) ?? 0).toBe(0);
    expect(sim.violations).toEqual([]);
  });

  it("the loader's misjudged erase at 0x40000 leaves exactly 64 bytes blank, and the check catches it", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const image = updateImage(syx);
    const { sim, d, failures } = await flashed(syx, [0x40000]);
    expect(failures).toBe(1);
    const nor = sim.nor.read(APP_AT, APP_LEN);
    const diff: number[] = [];
    for (let i = 0; i < nor.length; i++) if (nor[i] !== image[i]) diff.push(APP_AT + i);
    expect(diff[0]).toBe(0x40000);
    expect(diff[diff.length - 1]).toBeLessThanOrEqual(0x4003f);
    expect(sim.nor.read(0x40000, 0x40).every((b) => b === 0xff)).toBe(true);
    expect(sim.nor.read(0x40040, 0x40)).toEqual(image.subarray(0x20040, 0x20080)); // block 683 taken
    const bad = await verifyApp(d, image);
    const hole = Uint8Array.from(image.subarray(0x20000, 0x40000));
    hole.fill(0xff, 0, 0x40);
    expect(bad).toEqual([[0x40000, 0x20000, hash16(hole), hash16(image.subarray(0x20000, 0x40000))]]);
  });

  it("one skipped page anywhere is caught, in its own piece", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const image = updateImage(syx);
    const { sim, d } = await flashed(syx);
    sim.writeNor(0x6ffa0, new Uint8Array(32).fill(0xff)); // a page of the last block
    const bad = await verifyApp(d, image);
    expect(bad.map(([at, n]) => [at, n])).toEqual([[0x60000, 0xffd0]]);
  });

  it("a whole resend after a hole puts it right", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const image = updateImage(syx);
    const { sim, d } = await flashed(syx, [0x40000]);
    expect((await verifyApp(d, image)).length).toBe(1);
    sim.powerCycle("REC");
    await streamUpdate({ send: (m: number[] | Uint8Array) => sim.send(m) }, syx, {
      now: () => sim.clock.t * 1000,
      wait: async (ms: number) => sim.clock.advance(ms / 1000),
    });
    sim.powerCycle();
    expect(await verifyApp(d, image)).toEqual([]);
  });

  it("refuses, touching nothing, an empty, odd-length or past-bank-0 image", async () => {
    const { sim, d } = await flashed(await applyEdits(demoStockFile(), UNCHECKED_EDITS));
    const at = sim.transcript.length;
    await expect(verifyApp(d, new Uint8Array(0))).rejects.toThrow(WriteError);
    await expect(verifyApp(d, new Uint8Array(3))).rejects.toThrow("must be even and not empty");
    await expect(verifyApp(d, new Uint8Array(BANK - APP_AT + 2))).rejects.toThrow("runs past bank 0 (0x100000)");
    expect(sim.transcript.length).toBe(at);
  });

  it("with writer v1 it latches bank 0 again at the end", async () => {
    const syx = await applyEdits(demoStockFile(), UNCHECKED_EDITS);
    const { sim, d } = await flashed(syx);
    expect(await verifyApp(d, updateImage(syx), V1)).toEqual([]);
    expect(sim.bank).toBe(0);
    expect(V2.version).toBe(2);
  });
});
