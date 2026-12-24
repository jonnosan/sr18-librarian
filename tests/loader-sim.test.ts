/**
 * vectors/loader_sim.json: the simulator's boot loader (Download Ready) against jtx-remote's. A stock unit is
 * flashed with the synthetic stock file and then with its V2.07 (the monitor answers after the power cycle), and
 * back to stock; a recovery rewrites an erased sector and leaves its neighbours alone; a bad block hangs the loader
 * until a power cycle. The transcripts' digests and the NOR must be the Python's.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SR18 } from "../src/core/monitor";
import { toHex, fromHex } from "../src/core/wire";
import { buildSectorDownload, splitMessages, streamDownload, streamUpdate, SECTOR } from "../src/loader/download";
import { UNCHECKED_EDITS, applyEdits, demoStockFile, updateImage } from "../src/loader/firmware";
import { V2, verifyApp } from "../src/write/stub";
import { APP_AT, SimSR18, VERSION_AT } from "../src/sim/sim";
import { vector } from "./helpers";

const v = vector("loader_sim.json");

function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

function digest(tr: ["in" | "out", Uint8Array][]): string {
  const h = createHash("sha256");
  for (const [way, m] of tr) h.update(`${way} ${toHex(m)}\n`);
  return h.digest("hex");
}

function rampAt(off: number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = ((off + i) * 7 + ((off + i) >> 12)) & 0xff;
  return out;
}

function state(sim: SimSR18) {
  return {
    mode: sim.mode,
    os: sim.os,
    download_state: sim.downloadState,
    download_bytes: sim.downloadBytes,
    violations: sim.violations.length,
  };
}

/** The sim as a timed output, on its own clock (nothing really waits). */
function onClock(sim: SimSR18) {
  return {
    output: { send: (d: number[] | Uint8Array) => sim.send(d) },
    now: () => sim.clock.t * 1000,
    wait: async (ms: number) => sim.clock.advance(ms / 1000),
  };
}

describe("the boot loader matches jtx-remote's simulator", () => {
  it("flashes stock, then V2.07 (the monitor answers), then stock again", async () => {
    const stock = demoStockFile();
    const ours = await applyEdits(stock, UNCHECKED_EDITS);
    expect(sha(stock)).toBe(v.update.stock_sha256);
    expect(sha(ours)).toBe(v.update.v207_sha256);
    const sim = new SimSR18({ os: "auto", record: true });
    const d = new SR18(sim, { replyTimeoutMs: 200, now: () => sim.clock.t * 1000 });
    const appLen = 1706 * 192 + 80;
    let stocks = 0;
    for (const want of v.update.steps) {
      const at = sim.transcript.length;
      let result: unknown = null;
      if (want.op === "ping" || want.op === "ping_in_loader") {
        const s = await d.pingState(50);
        result = s.state === "ok" ? ["ok", [s.ver, s.sig]] : s.state === "error" ? ["error", s.op] : ["silent", null];
      } else if (want.op === "power_cycle_rec") sim.powerCycle("REC");
      else if (want.op === "power_cycle") sim.powerCycle();
      else if (want.op === "verify_v207") result = await verifyApp(d, updateImage(ours), V2);
      else if (want.op === "hole") sim.writeNor(0x40000, new Uint8Array(0x40).fill(0xff));
      else {
        const file = want.op === "flash_stock" ? stock : ours;
        if (want.op === "flash_stock") stocks++;
        const c = onClock(sim);
        const progress: [number, number][] = [];
        // jtx-remote reports after message k when k % 100 == 0 or it is the last, as (k + 1, n)
        const onProgress = (done: number, n: number) => {
          if ((done - 1) % 100 === 0 || done === n) progress.push([done, n]);
        };
        const t0 = sim.clock.t;
        const ts: number[] = [];
        const output = { send: (m: number[] | Uint8Array, at?: number) => (ts.push(at ?? NaN), c.output.send(m)) };
        const sent = await streamUpdate(output, file, { now: c.now, wait: c.wait, onProgress });
        // the waits after each message, the 4 s erase waits after messages 0, 682 and 1365 among them
        expect(sim.clock.t - t0, want.op).toBeCloseTo(want.result.slept, 6);
        const after = ts.map((t, k) => (k + 1 < ts.length ? (ts[k + 1] as number) - t : (t0 + want.result.slept) * 1000 - t));
        const eraseWaits = after.flatMap((ms, k) => (Math.abs(ms - 4000) < 1e-6 ? [k] : []));
        result = { sent, progress, slept: want.result.slept, erase_waits: eraseWaits };
      }
      const tr = sim.transcript.slice(at);
      expect(result, want.op).toEqual(want.result);
      expect(state(sim), want.op).toEqual(want.state);
      expect({ frames: tr.length, digest: digest(tr) }, want.op).toEqual({ frames: want.frames, digest: want.digest });
      expect(sha(sim.nor.read(APP_AT, appLen)), want.op).toBe(want.app_sha256);
      expect(toHex(sim.nor.read(VERSION_AT, 5))).toBe(want.version);
    }
    expect(stocks).toBe(2);
    expect(v.update.steps.filter((s: { op: string }) => s.op === "verify_v207").map((s: { result: unknown[] }) => s.result.length)).toEqual([0, 1]);
  });

  it("a recovery rewrites an erased sector and leaves its neighbours alone", async () => {
    const r = v.recovery;
    const base = 0x480000;
    const syx = await buildSectorDownload(rampAt, base);
    const sim = new SimSR18({ record: true });
    sim.writeNor(base - SECTOR, rampAt(base - SECTOR, 3 * SECTOR));
    sim.writeNor(base, new Uint8Array(SECTOR).fill(0xff));
    sim.writeNor(base + 0x100, new Uint8Array(0x100));
    sim.powerCycle("REC");
    const c = onClock(sim);
    const sent = await streamDownload(c.output, syx, { now: c.now, wait: c.wait });
    expect(sent).toBe(r.sent);
    expect(state(sim)).toEqual(r.state);
    expect({ frames: sim.transcript.length, digest: digest(sim.transcript) }).toEqual({ frames: r.frames, digest: r.digest });
    expect(sha(sim.nor.read(base, SECTOR))).toBe(r.sector_sha256);
    expect(sha(sim.nor.read(base - SECTOR, 3 * SECTOR))).toBe(r.around_sha256);
    expect(r.around_sha256).toBe(r.want_around_sha256);
    sim.powerCycle();
    expect(state(sim)).toEqual(r.after_power_cycle);
  });

  for (const h of v.hangs) {
    it(`loader: ${h.name}`, async () => {
      const recovery = splitMessages(await buildSectorDownload(rampAt, 0x480000));
      const sim = new SimSR18({ record: true });
      sim.powerCycle("REC");
      h.msgs.forEach((hexMsg: string, k: number) => {
        const m = fromHex(hexMsg);
        if (k < 3 && h.name === "bad_checksum" && k !== 1) expect(toHex(m)).toBe(toHex(recovery[k] as Uint8Array));
        sim.send(m);
        expect(state(sim), `${h.name} step ${k}`).toEqual(h.steps[k].state);
      });
      sim.powerCycle();
      expect(state(sim)).toEqual(h.after);
      expect(sim.screen()).not.toMatch(/Download/);
    });
  }

  it("the Demo unit's screen", () => {
    const sim = new SimSR18({ os: "auto" });
    expect(sim.screen()).toMatch(/V1\.02/);
    sim.powerCycle("REC");
    expect(sim.screen()).toBe("Download Ready");
    const bad = Uint8Array.from([0xf0, 0x00, 0x00, 0x0e, 0x2d, 0x03, 1, 2, 3, 0xf7]);
    sim.send(bad);
    expect(sim.screen()).toBe("download csum!");
  });
});
