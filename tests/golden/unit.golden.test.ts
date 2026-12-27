/**
 * The old page's device code beside the new, each on its own simulated unit behind a cable on a pretend clock: the same
 * bytes in the same order, also when an answer is lost or comes late, and never sooner after one another where the unit
 * needs the time. Here each piece alone; whole flows, with the old page's own views, are in flows.golden.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MidiPorts } from "jtx-panel-kit/core/midi";
import { sendTimed } from "jtx-panel-kit/install/send";
import { sha256 } from "jtx-panel-kit/files/bytes";
import { demoRom } from "../../src/demo";
import { changesLeft, setChannel, unitWasOff } from "../../src/jobs/channels";
import { recoveryPlan, updatePlan } from "../../src/loader/send";
import { buildSectorDownload, splitMessages } from "../../src/loader/download";
import { demoStockFile } from "../../src/loader/firmware";
import { PanelKeys } from "../../src/panel/keys";
import { readPanel } from "../../src/write/panel";
import { checkFactory, soundRomHashes } from "../../src/write/install";
import { selfTestMessage } from "../../src/jobs/cable";
import { KEYS, V1, V2, verifyApp } from "../../src/write/stub";
import type { SR18 } from "../../src/core/monitor";
import { DIAL_KEYS } from "../../src/panel/layout";
import { Unit } from "../../src/unit";
import { fromHex, parse, PING } from "../../src/core/wire";
import { Cable, type Fault, finished, pass, pretendTime, until } from "../cable";
import { OLD, old } from "./old";

beforeEach(pretendTime);
afterEach(() => vi.useRealTimers());

const cable = () => {
  const c = new Cable();
  c.sim.writeNor(0, demoRom());
  c.sim.powerCycle();
  return c;
};
async function oldUnit() {
  const c = cable(), { midiConnection } = await old("ui/connection.ts");
  const conn = await finished<any>(midiConnection(c.access, "in1", "out1"));
  await finished(conn.unit.pingState());
  await finished(conn.unit.identify());
  c.mark();
  return { c, conn, d: conn.unit };
}
async function newUnit() {
  const c = cable(), ports = new MidiPorts(c.access as never, null);
  await ports.choose("input", "in1");
  await ports.choose("output", "out1");
  const unit = new Unit(ports.port);
  ports.watch((link, back) => {
    if (link !== "open") unit.session.unplugged();
    if (back) unit.session.recheck();
  });
  await finished(unit.run(async () => undefined));
  c.mark();
  return { c, unit, ports };
}
const bytes = (c: Cable) => c.sent.map((s) => s.hex);
/** What happens to a promise, in a word. */
const how = (p: Promise<unknown>) => p.then(() => "ok", () => "failed");
const isPing = (hex: string) => parse(fromHex(hex))?.op === PING;

/** The same thing asked of both, with an answer lost or late at each of `at`. */
async function both(name: string, was: (d: any) => Promise<unknown>, now: (d: SR18) => Promise<unknown>, at: number[]) {
  for (const faults of [{}, ...at.flatMap((n): Record<number, Fault>[] => [{ [n]: "lost" }, { [n]: "late" }])]) {
    const a = await oldUnit(), b = await newUnit(), say = `${name} ${JSON.stringify(faults)}`;
    a.c.mark(faults);
    const wasEnd = await finished(how(was(a.d)));
    b.c.mark(faults);
    const nowEnd = await finished(how(b.unit.run(now)));
    expect(bytes(a.c).length, say).toBeGreaterThan(0);
    expect(bytes(b.c), say).toEqual(bytes(a.c));
    expect(nowEnd, say).toBe(wasEnd);
    // and the first thing asked afterwards
    a.c.mark();
    b.c.mark();
    await finished(how(a.d.peek(0x0042ee54, 1)));
    await finished(how(b.unit.run((d) => d.peek(0x0042ee54, 1))));
    // Where an answer was missed the old driver may have asked its ping within the same work already; the session asks once more
    // then. A ping changes nothing in the unit
    const more = bytes(b.c).length - bytes(a.c).length;
    expect(more === 0 || (more === 1 && Object.keys(faults).length > 0 && isPing(bytes(b.c)[0] as string)), `${say}: afterwards`).toBe(true);
    expect(bytes(b.c).slice(more), say).toEqual(bytes(a.c));
  }
}

describe.skipIf(!OLD)("the driver's work, beside the old page's", () => {
  it("the panel's screen, lights and run flag", async () => {
    const { readPanel: was } = await old("write/panel.ts");
    await both("panel", was, readPanel, [0, 1, 3]);
  });

  it("a channel read, and a stretch of the sound ROM over a bank's end", async () => {
    await both("channel", (d) => d.channel("perc"), (d) => d.channel("perc"), [0]);
    await both("flash", (d) => d.readFlash(0x1fff80, 0x120), (d) => d.readFlash(0x1fff80, 0x120), [0, 2, 4, 9]);
  });

  it("the hashes of the sound ROM, both writers, and the check of the app after an update", async () => {
    const { checkFactory: was } = await old("write/install.ts"), { verifyApp: wasApp, V1: v1, V2: v2 } = await old("write/stub.ts");
    const { tableFromImage } = await import("../../src/rom/factory");
    const table = tableFromImage(demoRom(), "demo");
    // the whole ROM is 252 sectors; a small one is enough for the order
    const some = { ...table, hashes: table.hashes.slice(0, 8) }, norEnd = 0x80000 + 8 * 0x20000;
    await both("factory v1", (d) => was(d, some, { norEnd, stub: v1 }), (d) => checkFactory(d, some, { norEnd, stub: V1 }), [3, 20, 25]);
    await both("factory v2", (d) => was(d, some, { norEnd, stub: v2 }), (d) => checkFactory(d, some, { norEnd, stub: V2 }), [24]);
    const image = demoRom().slice(0x20000, 0x20000 + 0x4ffd0);
    await both("app", (d) => wasApp(d, image, v2), (d) => verifyApp(d, image, V2), [5, 26]);
    expect(typeof soundRomHashes).toBe("function");
  });
});

describe.skipIf(!OLD)("keys, pads and the dial, beside the old page's", () => {
  /** Two pages, one hand: `hand(keys, dialled)` does the same on both. */
  async function hands(hand: (k: { down(c: number, o?: { latch?: boolean }): void; up(c: number): void; turn(n: number): void; all(): void }) => Promise<void>, faults: Record<number, Fault> = {}, settle = 1500) {
    const a = await oldUnit(), b = await newUnit(), { keysFor } = await old("ui/panelKeys.ts");
    const was = keysFor(a.conn), now = new PanelKeys(b.unit);
    a.c.mark(faults);
    await hand({ down: (c, o) => was.keyDown(c, o), up: (c) => was.keyUp(c), turn: (n) => was.turn(n), all: () => was.releaseAll() });
    await pass(settle);
    b.c.mark(faults);
    await hand({ down: (c, o) => now.down(c, o), up: (c) => now.up(c), turn: (n) => now.turn(n), all: () => now.releaseAll() });
    await pass(settle);
    return { a, b, was, now };
  }
  /** The time before each message: the unit's own debounce needs it between a poke of the idle bytes and what comes next. */
  const gaps = (c: Cable) => c.sent.slice(1).map((s, i) => s.t - (c.sent[i] as { t: number }).t);

  it("every key and every pad: down, held, up", async () => {
    for (const [name, code] of Object.entries(KEYS)) {
      if (name === "RECSET") continue;
      const { a, b } = await hands(async (k) => (k.down(code), await pass(120), k.up(code)));
      expect(bytes(a.c).length, name).toBeGreaterThan(2);
      expect(bytes(b.c), name).toEqual(bytes(a.c));
      const was = gaps(a.c);
      gaps(b.c).forEach((g, i) => expect(g, `${name}: gap ${i}`).toBeGreaterThanOrEqual((was[i] as number) - 0.5));
      expect(b.c.sim.violations, name).toEqual([]);
      expect(b.c.sim.keyEvents, name).toEqual(a.c.sim.keyEvents);
    }
  });

  it("RECORD SETUP: nothing at all", async () => {
    const { a, b } = await hands(async (k) => (k.down(9), k.up(9), k.down(9, { latch: true }), k.up(9)));
    expect(bytes(a.c)).toEqual([]);
    expect(bytes(b.c)).toEqual([]);
  });

  it("a chord with a held key: MUTE latched, DRUM, MUTE again; and STOP letting go of it first", async () => {
    const chord = await hands(async (k) => {
      k.down(KEYS.MUTE!, { latch: true }); k.up(KEYS.MUTE!); await pass(300);
      k.down(KEYS.DRUM!); await pass(60); k.up(KEYS.DRUM!); await pass(300);
      k.down(KEYS.MUTE!); k.up(KEYS.MUTE!);
    });
    expect(bytes(chord.b.c)).toEqual(bytes(chord.a.c));
    expect([...chord.b.c.sim.ram.slice(0x0042ef00, 0x0042ef03)]).toEqual([1, 0, 0]);
    const stop = await hands(async (k) => {
      k.down(KEYS.ROLL!, { latch: true }); k.up(KEYS.ROLL!); await pass(300);
      k.down(KEYS.STOP!); await pass(60); k.up(KEYS.STOP!);
    });
    expect(bytes(stop.b.c)).toEqual(bytes(stop.a.c));
  });

  it("two pads one after the other before the first is answered", async () => {
    const { a, b } = await hands(async (k) => (k.down(KEYS.PAD1!), k.up(KEYS.PAD1!), k.down(KEYS.PAD2!), k.up(KEYS.PAD2!)));
    expect(bytes(b.c)).toEqual(bytes(a.c));
  });

  it("the dial: on, back, more than may wait; with TAP held", async () => {
    for (const turns of [[3], [-2], [4, -6], [40]]) {
      const { a, b } = await hands(async (k) => { for (const n of turns) k.turn(n); }, {}, 6000);
      expect(bytes(a.c).length).toBeGreaterThan(0);
      expect(bytes(b.c), String(turns)).toEqual(bytes(a.c));
      expect(b.c.sim.keyEvents).toEqual(a.c.sim.keyEvents);
    }
    const tempo = await hands(async (k) => { k.down(KEYS.TAP!, { latch: true }); k.up(KEYS.TAP!); await pass(300); k.turn(2); await pass(1500); k.all(); });
    expect(bytes(tempo.b.c)).toEqual(bytes(tempo.a.c));
    expect(tempo.b.c.sim.tempo).toBe(122);
    expect(DIAL_KEYS.inc).toBe(KEYS.INC);
  });

  it("an answer lost or late: no key stays held in the unit, on either page", async () => {
    const { readPanel: wasRead } = await old("write/panel.ts");
    for (const code of [KEYS.PAD1!, KEYS.MUTE!, KEYS.INC!, KEYS.PLAY!])
      for (const n of [0, 1, 2, 3])
        for (const f of ["lost", "late"] as const) {
          const { a, b, was, now } = await hands(async (k) => (k.down(code), await pass(120), k.up(code)), { [n]: f }, 9000);
          // both read the panel all the time: that is what brings an owed up
          for (let i = 0; i < 3; i++) {
            await finished(how(wasRead(a.d).then(() => was.heard())));
            await finished(how(b.unit.run(readPanel)));
            await pass(500);
          }
          const say = `key ${code}, answer ${n} ${f}`;
          expect([...b.c.sim.ram.slice(0x0042ef3c, 0x0042ef42)], say).toEqual([255, 255, 255, 255, 255, 255]);
          expect(now.layer.held.size, say).toBe(0);
          expect(b.c.sim.violations, say).toEqual([]);
          // no key is ever pressed twice for one press, whatever got lost. INC repeats in the unit while its byte is flipped: the old page
          // left it so until the next key, the new one asks again at once and lets go as soon as the unit answers
          const downs = (c: Cable) => c.sim.keyEvents.filter(([k, w]) => k === code && w === "down").length;
          if (code === KEYS.INC) expect(downs(b.c), say).toBeLessThanOrEqual(15);
          else expect([downs(b.c) <= 1, downs(b.c)], say).toEqual([true, downs(a.c)]);
        }
  });

  it("the tab closing with keys held, and with a down on its way: the same bytes put back", async () => {
    for (const wait of [400, 12]) {
      const a = await oldUnit(), b = await newUnit(), { keysFor } = await old("ui/panelKeys.ts"), was = keysFor(a.conn), now = new PanelKeys(b.unit);
      was.keyDown(KEYS.PAD1); was.keyDown(KEYS.MUTE, { latch: true });
      now.down(KEYS.PAD1!); now.down(KEYS.MUTE!, { latch: true });
      await pass(wait);
      expect(was.releaseNow()).toBe(true);
      expect(now.releaseAtOnce()).toBe(true);
      await pass(2000);
      // (the old page let go of nothing before the unit's idle bytes had been read, and a page that then stayed pressed the key)
      for (const [who, x] of wait > 100 ? ([["old", a], ["new", b]] as const) : ([["new", b]] as const)) expect([...x.c.sim.ram.slice(0x0042ef3c, 0x0042ef42)], `${who} ${wait} ms`).toEqual([255, 255, 255, 255, 255, 255]);
      // a closing page can't wait between two keys' let-goes, and never did
      expect(b.c.sim.violations.length, `${wait} ms`).toBeLessThanOrEqual(a.c.sim.violations.length);
    }
  });
});

describe.skipIf(!OLD)("the cable test, beside the old page's", () => {
  it("the same message", async () => {
    const { selfTestMessage: was } = await old("core/selftest.ts");
    for (const n of [0, 1, 0x7f, 0x80, 0x1ffffe]) expect(selfTestMessage(n)).toEqual(was(n));
  });
});

describe.skipIf(!OLD)("a layer's channel, beside the old page's", () => {
  it("one poke and the read back; no more in a row than leave a later job its first poke", async () => {
    const a = await oldUnit(), b = await newUnit();
    unitWasOff(null);
    for (let i = 1; i <= 5; i++) {
      await finished(a.d.setChannel("perc", i).then(() => a.d.channel("perc")));
      expect(await finished(setChannel(b.unit, "Interface", "perc", i))).toBe(i);
    }
    expect(bytes(b.c)).toEqual(bytes(a.c));
    expect(changesLeft(b.unit, "Interface")).toBe(0);
    await expect(finished(setChannel(b.unit, "Interface", "perc", 6))).rejects.toThrow(/switched off/);
    expect(bytes(b.c)).toEqual(bytes(a.c));
    unitWasOff("Interface");
    // the driver's own count stands: the unit has run nothing since
    expect(changesLeft(b.unit, "Interface")).toBe(0);
  });
});

describe.skipIf(!OLD)("what goes to Download Ready, beside the old page's", () => {
  /** The times at which each message begins on the cable. */
  async function streams(was: (out: unknown) => Promise<unknown>, now: (send: (m: Uint8Array) => void) => Promise<unknown>) {
    const a = new Cable({ os: "auto" }), b = new Cable({ os: "auto" });
    for (const c of [a, b]) (c.sim.writeNor(0, demoRom()), c.sim.powerCycle("REC"));
    await finished(was({ send: (m: number[], ts?: number) => a.access.outputs.get("out1")!.send(m, ts) }));
    await finished(now((m) => b.access.outputs.get("out1")!.send(m)));
    expect(b.sent.map((s) => s.hex)).toEqual(a.sent.map((s) => s.hex));
    for (let i = 1; i < a.sent.length; i++) {
      const gap = (c: Cable) => c.sent[i]!.t - c.sent[i - 1]!.t;
      if (gap(b) < gap(a)) throw new Error(`message ${i}: ${gap(b)} ms after the last, the old page ${gap(a)}`);
    }
    await pass(3000);
    expect(b.sim.downloadState).toBe("ready");
    return { a, b };
  }
  it("an update: every message, and no gap shorter (4 s after each block that erases)", async () => {
    const { streamUpdate } = await old("loader/download.ts"), syx = demoStockFile(), sum = await sha256(syx);
    const { a, b } = await streams((out) => streamUpdate(out, syx), async (send) => expect(await sendTimed({ send, lost: () => null }, syx, updatePlan(syx, sum))).toEqual({ is: "done" }));
    expect(b.sent.length).toBe(1707);
    const long = (c: Cable) => c.sent.slice(1).flatMap((s, i) => (s.t - c.sent[i]!.t >= 4000 ? [i] : []));
    expect(long(b)).toEqual([0, 682, 1365]);
    expect(long(a)).toEqual([0, 682, 1365]);
    expect(b.sim.nor.read(0x20000, 0x50000)).toEqual(a.sim.nor.read(0x20000, 0x50000));
  });
  it("one sector put back: the same", async () => {
    const { streamDownload } = await old("loader/download.ts"), rom = demoRom(), syx = await buildSectorDownload((at, n) => rom.slice(at, at + n), 0x80000), plan = await recoveryPlan(syx);
    const { b } = await streams((out) => streamDownload(out, syx), (send) => sendTimed({ send, lost: () => null }, syx, plan));
    expect(b.sent.length).toBe(splitMessages(syx).length);
    expect(b.sim.nor.read(0x80000, 0x20000)).toEqual(rom.slice(0x80000, 0xa0000));
  });
});

it.skipIf(!OLD)("the pretend cable itself: an answer that is late comes after the page has given up on it", async () => {
  const { c, unit } = await newUnit();
  c.mark({ 0: "late" });
  await expect(finished(unit.run((d) => d.peek(0x0042ee54, 1)))).rejects.toThrow();
  await until(() => c.answers > 0);
  expect(unit.session.status.phase).toBe("silent");
});
