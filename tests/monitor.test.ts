import { describe, expect, it } from "vitest";
import {
  CORE_MMR_LO,
  FLASH_BANK_BYTES,
  FLASH_BANK_LATCH,
  FLASH_NUM_BANKS,
  FLASH_WINDOW,
  LAYERS,
  PRODUCT_BYTE,
  SAVE_SETUP,
  SETUP_BASE,
  SR18,
  TransportRefused,
  channelAddr,
} from "../src/core/monitor";
import { CALL, ERROR, MON_MAX_PEEK, MON_MAX_POKE, PEEK, PING, PING_TIMEOUT_MS, POKE, REPLY } from "../src/core/wire";
import { MON_SIG, MON_VER } from "../src/sim/sim";
import { cableTest } from "../src/core/selftest";
import { SimSR18 } from "../src/sim/sim";
import {
  APP_DATA,
  APP_DATA_MIRROR,
  BUF,
  CUR_PLAYER,
  FILESYS_PTR,
  FLASHWRITE,
  FW_CODE,
  FW_PARAMS,
  GAP,
  OP_CALL,
  OP_COPY,
  OP_ERASE,
  OP_HASH,
  OP_NOP,
  OP_PROGRAM_BUF,
  OP_SF_READ,
  OP_SF_WRITE,
  REFUSED_KEYS,
  RUN,
  RUNNING,
  SCREEN,
  SECTOR,
  SONG_MGR,
  SOUNDROM_LO,
  STAGE,
} from "../src/write/stub";
import { createHash } from "node:crypto";
import { vector } from "./helpers";
import { PIECE_READ, READ_TRIES } from "../src/rom/dumprom";
import { NUM_BANKS } from "../src/rom/dumpstore";
import { HDR, MULTISAMPLES, PATTERNS, PROGRAMS, REC, SAMPLES, SONGS, TOC_AT } from "../src/rom/soundrom";
import { BANK, DESC, FF_PAGE_AT, FW_CODE_V2, NOR_END, OP_NOR_HASH, OP_VERSION, V2_SIG, WINDOW } from "../src/write/stub";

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
    await expect(d.poke(0x1f4200, [1])).rejects.toThrow(/after 6 without a call/);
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

  it("a poke whose chunks would pass the count is refused whole, before any chunk is sent", async () => {
    const { sim, d } = unit();
    for (let i = 0; i < 5; i++) await d.poke(0x1f4000, [i]);
    const before = sim.transcript.length;
    await expect(d.poke(0x1f4000, new Uint8Array(96))).rejects.toBeInstanceOf(TransportRefused);
    expect(sim.transcript.length).toBe(before);
    expect(d.pokesSinceCall).toBe(5);
  });

  it("a peek reply that carries no data is an error, not an endless loop", async () => {
    const sim = new SimSR18();
    const send = sim.send.bind(sim);
    const port = Object.assign(Object.create(sim), {
      send: (m: ArrayLike<number>) => {
        const a = Array.from(m);
        if (a[6] === 0x01) sim.sendOutMidi([[...a.slice(0, 6), 0x41, ...a.slice(7, 14), 0xf7]]);
        else send(m);
      },
    });
    const d = new SR18(port, { now: () => sim.clock.t * 1000 });
    await expect(d.peek(0x1f4000, 4)).rejects.toThrow(/no data/);
  });

  it("guard off: the sim records the broken rule instead", async () => {
    const sim = new SimSR18({ strict: false });
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, guard: false, replyTimeoutMs: 50 });
    for (let i = 0; i < 6; i++) await d.poke(0x1f4000, [i]);
    await d.poke(0x1f4000, [9]); // stored and answered, as the unit does
    expect(sim.violations).toHaveLength(1);
    expect(sim.wedged).toBeNull();
    expect(sim.ram[0x1f4000]).toBe(9);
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

  it("a stub call before the stub is loaded crashes the unit; after loading, the no-op and the writes run", async () => {
    const { sim, d } = unit({ strict: false });
    await d.poke(FW_PARAMS, [OP_NOP, 0, 0, 0]);
    await d.poke(FW_CODE, FLASHWRITE);
    expect(await d.call(FW_CODE)).toBe(0);
    await d.poke(FW_PARAMS, [6, 0, 0, 0]);
    expect(await d.call(FW_CODE)).toBe(0);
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

  it("every constant the manifest records from jtx-remote matches the TypeScript", () => {
    const c = vector("manifest.json").constants;
    const ts: Record<string, unknown> = {
      MON_VER, MON_SIG, FW_CODE, FW_PARAMS, SCREEN, RUNNING, CUR_PLAYER, SONG_MGR, FILESYS_PTR, SETUP_BASE, RUN,
      BUF, STAGE, SAVE_SETUP, FLASH_WINDOW, FLASH_BANK_LATCH, FLASH_BANK_BYTES, FLASH_NUM_BANKS, CORE_MMR_LO,
      MON_MAX_PEEK, MON_MAX_POKE, PING_TIMEOUT_MS, PING, PEEK, POKE, CALL, REPLY, ERROR, OP_ERASE, OP_PROGRAM_BUF,
      OP_COPY, OP_HASH, OP_SF_WRITE, OP_SF_READ, OP_CALL, OP_NOP, SECTOR, SOUNDROM_LO,
      REFUSED_KEYS: [...REFUSED_KEYS].sort(),
      LAYERS: { ...LAYERS },
      PIECE_READ, READ_TRIES, NUM_BANKS, BANK, WINDOW, DESC, TOC_AT, REC, HDR, SAMPLES, MULTISAMPLES, PATTERNS, SONGS,
      PROGRAMS: { ...PROGRAMS },
      FW_CODE_V2, V2_SIG, OP_NOR_HASH, OP_VERSION, FF_PAGE_AT, NOR_END, PRODUCT_BYTE,
      GAP: [...GAP], APP_DATA: [...APP_DATA], APP_DATA_MIRROR: [...APP_DATA_MIRROR],
    };
    for (const k of Object.keys(c)) if (!k.startsWith("FLASHWRITE")) expect([k, ts[k]]).toEqual([k, c[k]]);
    expect(Object.keys(c).length).toBeGreaterThan(30);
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

describe("a real unit's connection: pings only until it answers, nothing after it ends", () => {
  it("requireAnswer: every request but a ping is held back until a ping answers as V2.07", async () => {
    const sim = new SimSR18({ record: true });
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, requireAnswer: true });
    await expect(d.peek(SCREEN, 4)).rejects.toThrow(TransportRefused);
    await expect(d.poke(BUF, [1])).rejects.toThrow(/Press Check unit first/);
    await expect(d.call(FW_CODE)).rejects.toThrow(TransportRefused);
    await expect(d.identify()).rejects.toThrow(TransportRefused);
    await expect(d.readFlash(0, 4)).rejects.toThrow(TransportRefused);
    expect(sim.transcript).toEqual([]);
    expect((await d.pingState()).state).toBe("ok");
    expect(d.answered).toBe(true);
    expect((await d.peek(SCREEN, 4)).length).toBe(4);
  });

  it("a ping that isn't answered closes the gate again", async () => {
    const sim = new SimSR18({ os: "1.02" });
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, requireAnswer: true });
    expect((await d.pingState()).state).toBe("silent");
    expect(d.answered).toBe(false);
    await expect(d.peek(SCREEN, 4)).rejects.toThrow(TransportRefused);
  });

  it("an ended connection (its signal aborted) sends nothing more", async () => {
    const sim = new SimSR18({ record: true });
    const ctl = new AbortController();
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, signal: ctl.signal });
    await d.peek(SCREEN, 4);
    const n = sim.transcript.length;
    ctl.abort(new Error("the MIDI port was unplugged"));
    await expect(d.peek(SCREEN, 4)).rejects.toThrow(/unplugged/);
    await expect(d.pingState()).rejects.toThrow(/unplugged/);
    expect(sim.transcript.length).toBe(n);
  });
});
