import { describe, expect, it } from "vitest";
import { FLASH_BANK_LATCH, SR18, TransportRefused, channelAddr } from "../src/core/monitor";
import { cableTest } from "../src/core/selftest";
import { SimSR18 } from "../src/sim/sim";
import { SimNotModelled } from "../src/sim/stub";
import { FLASHWRITE, FW_CODE, FW_PARAMS, OP_NOP } from "../src/write/stub";
import { createHash } from "node:crypto";
import { vector } from "./helpers";

function unit(opts: ConstructorParameters<typeof SimSR18>[0] = {}) {
  const sim = new SimSR18({ record: true, ...opts });
  const d = new SR18(sim, { now: () => sim.clock.t * 1000 });
  return { sim, d };
}

describe("transport limits", () => {
  it("refuses a poke outside the allow-list before sending anything", async () => {
    const { sim, d } = unit();
    await expect(d.poke(0x300000, [1])).rejects.toBeInstanceOf(TransportRefused);
    await expect(d.poke(0x200210, [1])).rejects.toBeInstanceOf(TransportRefused);
    await expect(d.poke(0x1f35b0, new Uint8Array(16))).rejects.toBeInstanceOf(TransportRefused); // starts below the gap
    await expect(d.poke(0x1ffff0, new Uint8Array(32))).rejects.toBeInstanceOf(TransportRefused); // runs past 2 MB
    await expect(d.poke(0xffe02004, [1])).rejects.toBeInstanceOf(TransportRefused);
    expect(sim.transcript).toEqual([]);
  });

  it("allows the latch, the stub, its parameters, the gap and the Setup layer bytes", async () => {
    const { sim, d } = unit();
    await d.poke(FLASH_BANK_LATCH, [0, 3]);
    await d.poke(FW_CODE, FLASHWRITE);
    await d.poke(FW_PARAMS, new Uint8Array(16));
    await d.poke(0x1f35b8, [1, 2]);
    await d.poke(channelAddr("bass"), [5]);
    expect(sim.bank).toBe(3);
    expect(sim.ram[channelAddr("bass")]).toBe(5);
    expect(sim.violations).toEqual([]);
  });

  it("refuses a seventh data poke without a call; a call resets the count; the stub and latch do not count", async () => {
    const { sim, d } = unit();
    await d.poke(FW_CODE, FLASHWRITE); // 14 pokes of the stub's own code: not counted
    for (let i = 0; i < 6; i++) await d.poke(0x1f4000 + 48 * i, new Uint8Array(48).fill(i));
    await d.selectBank(2); // the latch: not counted
    await expect(d.poke(0x1f4200, [1])).rejects.toThrow(/6 pokes without a call/);
    await expect(d.poke(0x1f4000, new Uint8Array(49))).rejects.toBeInstanceOf(TransportRefused);
    await d.poke(FW_PARAMS, [OP_NOP, 0, 0, 0]).catch((e) => e); // a 7th data poke: refused too
    expect(d.pokesSinceCall).toBe(6);
    await d.call(0x12345);
    await d.poke(0x1f4200, [1]);
    expect(sim.violations).toEqual([]);
  });

  it("a 96-byte poke counts as two pokes", async () => {
    const { d } = unit();
    await d.poke(0x1f4000, new Uint8Array(96));
    expect(d.pokesSinceCall).toBe(2);
  });

  it("guard off: the sim records the broken rule instead", async () => {
    const sim = new SimSR18({ strict: false });
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, guard: false, replyTimeoutMs: 50 });
    for (let i = 0; i < 6; i++) await d.poke(0x1f4000, [i]);
    await expect(d.poke(0x1f4000, [9])).rejects.toThrow(/no poke reply/);
    expect(sim.violations).toHaveLength(1);
  });
});

describe("one request at a time", () => {
  it("requests issued together run one after another and each gets its own reply", async () => {
    const sim = new SimSR18({ record: true });
    let outstanding = false;
    const watched = {
      label: "watched",
      send: (m: ArrayLike<number>) => {
        expect(outstanding).toBe(false); // never a second request before the first's reply was read
        outstanding = true;
        sim.send(m);
      },
      recv: async (ms: number) => {
        await new Promise((r) => setTimeout(r, 0)); // give anything else a chance to run in between
        const m = await sim.recv(ms);
        if (m) outstanding = false;
        return m;
      },
      drain: () => sim.drain(),
      listen: sim.listen.bind(sim),
      close: () => {},
    };
    const d = new SR18(watched, { now: () => sim.clock.t * 1000 });
    const [a, b, c, e] = await Promise.all([
      d.peek(channelAddr("drums"), 1),
      d.pingState(),
      d.readFlash(0x100000 - 8, 16),
      d.peek(channelAddr("bass"), 1),
    ]);
    expect(a[0]).toBe(10);
    expect(b).toEqual({ state: "ok", ver: 1, sig: 0x4d });
    expect(c).toHaveLength(16);
    expect(e[0]).toBe(1);
    // the transcript alternates request, reply: never two requests before a reply
    const ways = sim.transcript.map(([w]) => w[0]).join("");
    expect(ways).toBe("io".repeat(ways.length / 2));
    expect(sim.bank).toBe(0);
  });

  it("a failed request does not block the next", async () => {
    const { d } = unit();
    await expect(d.selectBank(40)).rejects.toThrow();
    expect(await d.version()).toEqual([1, 0x4d]);
  });
});

describe("the Demo unit", () => {
  it("stock 1.02 is silent; error replies; os=auto reads the version string", async () => {
    expect(await unit({ os: "1.02" }).d.pingState(100)).toEqual({ state: "silent" });
    expect(await unit({ refuse: { 0: [0] } }).d.pingState()).toEqual({ state: "error", op: 0 });
    const auto = unit({ os: "auto" });
    expect(await auto.d.pingState(100)).toEqual({ state: "silent" });
    auto.sim.writeNor(0x62af4, [...new TextEncoder().encode("V2.07")]);
    auto.sim.powerCycle();
    expect(await auto.d.pingState()).toMatchObject({ state: "ok" });
  });

  it("a stub call before the stub is loaded crashes the unit; after loading, the no-op runs; other ops are not modelled", async () => {
    const { sim, d } = unit({ strict: false });
    await d.poke(FW_PARAMS, [OP_NOP, 0, 0, 0]);
    await d.poke(FW_CODE, FLASHWRITE);
    expect(await d.call(FW_CODE)).toBe(0);
    await d.poke(FW_PARAMS, [5, 0, 0, 0]);
    await expect(d.call(FW_CODE)).rejects.toBeInstanceOf(SimNotModelled);
    const fresh = unit({ strict: false });
    fresh.d.replyTimeoutMs = 50;
    await expect(fresh.d.call(FW_CODE)).rejects.toThrow(/no call reply/);
    expect(fresh.sim.wedged).toMatch(/before it was loaded/);
    expect(sim.wedged).toBeNull();
  });

  it("the stub bytes are jtx-remote's (sha256 in the manifest)", () => {
    const m = vector("manifest.json");
    expect(FLASHWRITE.length).toBe(m.constants.FLASHWRITE_len);
    expect(createHash("sha256").update(FLASHWRITE).digest("hex")).toBe(m.constants.FLASHWRITE_sha256);
    expect(FW_CODE).toBe(m.constants.FW_CODE);
    expect(FW_PARAMS).toBe(m.constants.FW_PARAMS);
  });
});

describe("cable self-test against the Demo unit", () => {
  const now = async () => {};
  it("THRU off: no echo", async () => {
    expect((await cableTest(new SimSR18({ os: "1.02" }), { wait: now })).verdict).toBe("none");
  });
  it("THRU on: one echo", async () => {
    const r = await cableTest(new SimSR18({ os: "1.02", thru: true }), { wait: now });
    expect(r).toMatchObject({ verdict: "one", echoes: 1, others: 0 });
  });
  it("a loop: more than one", async () => {
    const sim = new SimSR18({ os: "1.02", thru: true });
    const loop = { ...sim, label: "loop", send: (m: ArrayLike<number>) => { sim.send(m); sim.send(m); }, recv: sim.recv.bind(sim), drain: sim.drain.bind(sim), listen: sim.listen.bind(sim), close: () => {} };
    expect((await cableTest(loop, { wait: now })).verdict).toBe("loop");
  });
});
