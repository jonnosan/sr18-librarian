/** The page below its views: who is asked what, when nothing may be sent, and what a second tab, a pulled cable and a hidden tab do. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOTAL, backUp, removeBackup } from "../src/jobs/backup";
import { DEMOS, resetDemos } from "../src/demo";
import { FLASHWRITE, KEYS } from "../src/write/stub";
import { IDLE } from "../src/write/keys";
import { PRODUCT_BYTE } from "../src/core/monitor";
import { PEEK, POKE, fromHex, frame, fromV7, parse, toHex, v7 } from "../src/core/wire";
import { MemoryStores } from "../src/rom/dumpstore";
import { UNIT_LOCK, withFiles } from "../src/rom/files";
import type { Model } from "../src/model";
import { type Cable, breath, finished, isRegular, pass, pretendTime, until } from "./cable";
import { PING, answered, browser, cable, page } from "./pages";

let open: Model[] = [], store: Map<string, string>;
const kept = async (p: Promise<Model>) => { const m = await p; open.push(m); return m; };
beforeEach(() => { pretendTime(); store = browser(); resetDemos(); open = []; });
afterEach(async () => {
  for (const m of open) m.stop();
  await breath();
  delete (globalThis as { document?: unknown }).document;
  vi.useRealTimers();
});
const hex = (c: Cable) => c.sent.map((s) => s.hex);
const at = (h: string) => { const p = parse(fromHex(h)); return p && p.op !== 0 ? `${p.op === PEEK ? "peek" : p.op === POKE ? "poke" : "call"} ${fromV7(p.payload.slice(0, 5)).toString(16)}` : "ping"; };
const idleBytes = (c: Cable) => [...c.sim.ram.slice(IDLE, IDLE + 6)];

describe("a unit on V2.07", () => {
  it("one ping, the product, and then the panel about three times a second, never closer than 150 ms", async () => {
    const c = cable(), m = await kept(answered(c));
    expect(m.linked && m.firmware).toBe("V2.07");
    expect(m.found).toMatchObject({ ok: true, id: { key: "sr18" } });
    expect(hex(c).slice(0, 2)).toEqual([PING, toHex(frame(PEEK, [...v7(PRODUCT_BYTE, 5), ...v7(1, 2)]))]);
    c.mark();
    await pass(10_000);
    expect(hex(c).every(isRegular)).toBe(true);
    expect(hex(c).includes(PING)).toBe(false);
    const rounds = c.sent.filter((_, i) => i % 4 === 0);
    expect(rounds.length).toBeGreaterThan(18);
    expect(rounds.length).toBeLessThan(34);
    for (let i = 4; i < c.sent.length; i += 4) expect(c.sent[i]!.t - c.sent[i - 1]!.t).toBeGreaterThan(150);
    expect(m.log.entries.some((e) => e.text.startsWith("ping"))).toBe(true);
    expect(m.log.pollCount).toBeGreaterThan(100);
  });

  it("nothing in a hidden tab; with Live off a ping now and then", async () => {
    const c = cable(), doc = { visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined };
    (globalThis as { document?: unknown }).document = doc;
    const m = await kept(answered(c));
    doc.visibilityState = "hidden";
    await pass(500);
    c.mark();
    await pass(60_000);
    expect(hex(c)).toEqual([]);
    doc.visibilityState = "visible";
    m.setLive(false);
    await pass(1000);
    c.mark();
    await pass(30_000);
    expect(new Set(hex(c))).toEqual(new Set([PING]));
    expect(c.sent.length).toBeGreaterThan(3);
    expect(c.sent.length).toBeLessThan(8);
  });

  it("falls silent: a ping every three seconds, and the panel again by itself", async () => {
    const c = cable(), m = await kept(answered(c));
    c.sim.wedged = "switched off";
    await until(() => !m.linked, "silence");
    c.mark();
    await pass(30_000);
    expect(new Set(hex(c))).toEqual(new Set([PING]));
    expect(c.sent.length).toBeLessThan(11);
    c.sim.powerCycle();
    await until(() => m.linked, "it is back");
    m.setLive(true);
    await pass(1000);
    expect(hex(c).at(-1)).not.toBe(PING);
  });

  it("the ports are remembered by name, and the same ones taken next time without asking", async () => {
    const c = cable();
    await kept(answered(c)).then((m) => m.stop());
    expect(JSON.parse(store.get("sr18-ports")!)).toEqual({ input: "Interface", output: "Interface" });
    const { Model: M } = await import("../src/model"), m = new M({ midi: async () => c.access as never, stores: new MemoryStores() });
    open.push(m);
    await finished(m.connect());
    await until(() => m.linked, "the same ports");
    expect(m.link.words).toBe("Interface");
  });
});

describe("a unit that must be left alone", () => {
  it("on stock firmware: three pings and then nothing, until its owner asks again", async () => {
    const c = cable({ os: "1.02" }), m = await kept(page(c));
    await until(() => m.gaveUp, "it gives up");
    await pass(120_000);
    expect(hex(c)).toEqual([PING, PING, PING]);
    expect(m.linked).toBe(false);
    m.askAgain();
    await pass(60_000);
    expect(c.sent.length).toBe(6);
    m.expect(20_000); // after an update: again and again, for as long as was said
    await pass(60_000);
    expect(c.sent.length).toBeGreaterThan(10);
    expect(c.sent.length).toBeLessThan(18);
    expect(new Set(hex(c))).toEqual(new Set([PING]));
  });

  it("the cable test: one message, only when asked for, and only while nobody answers", async () => {
    const c = cable({ os: "1.02", thru: true }), m = await kept(page(c));
    await until(() => m.gaveUp, "it gives up");
    c.mark();
    expect((await finished(m.testCable()))?.verdict).toBe("one");
    expect(hex(c).length).toBe(1);
    expect(hex(c)[0]).toMatch(/^f07d53523138.*f7$/);
    m.stop();
    const d = cable(), n = await kept(answered(d));
    d.mark();
    expect(await finished(n.testCable())).toBeNull();
    expect(hex(d).every(isRegular)).toBe(true);
  });

  it("an unknown build, or one that answers with an error: nothing but the ping, whatever is asked", async () => {
    for (const o of [{ pingPayload: [2, 9] }, { refuse: { 0: [0] } }, { pingPayload: [1] }]) {
      const c = cable(o), m = await kept(page(c));
      await until(() => m.strange, "its answer");
      m.keys?.press(KEYS.PLAY!);
      m.keys?.turn(3);
      await expect(finished(m.unit!.run((d) => d.peek(0x1000, 4)))).rejects.toThrow();
      const end = await finished(backUp(m.place!, { stop: new AbortController().signal, progress: () => undefined }));
      expect(end.end).toBe("stopped");
      await pass(60_000);
      expect(new Set(hex(c)), JSON.stringify(o)).toEqual(new Set([PING]));
      expect(m.linked).toBe(false);
      m.stop();
    }
  });
});

describe("keys left held", () => {
  it("the port goes with MUTE held: the first thing after the next answer puts its byte back", async () => {
    const c = cable(), m = await kept(answered(c));
    m.keys!.down(KEYS.MUTE!, { latch: true });
    m.keys!.up(KEYS.MUTE!);
    await pass(500);
    expect(idleBytes(c)[5]).toBe(0x7f);
    c.unplug();
    await pass(2000);
    expect(m.keys!.state().note?.text).toContain("MUTE");
    c.mark();
    c.plug();
    await until(() => m.linked && !!m.found, "it is back");
    expect(hex(c).slice(0, 4).map(at)).toEqual(["ping", `peek ${IDLE.toString(16)}`, `poke ${(IDLE + 5).toString(16)}`, `peek ${PRODUCT_BYTE.toString(16)}`]);
    expect(idleBytes(c)).toEqual([255, 255, 255, 255, 255, 255]);
    m.keys!.press(KEYS.PAD1!); // and keys work
    await pass(500);
    expect(c.sim.keyEvents.some(([k]) => k === KEYS.PAD1)).toBe(true);
  });

  it("disconnecting, another port chosen, and a long job: let go first", async () => {
    const c = cable(), m = await kept(answered(c));
    m.keys!.down(KEYS.TAP!, { latch: true });
    await pass(500);
    expect(idleBytes(c)).not.toEqual([255, 255, 255, 255, 255, 255]);
    const stop = new AbortController(), run = backUp(m.place!, { stop: stop.signal, progress: () => stop.abort() });
    c.mark();
    await finished(run);
    expect(at(hex(c).filter((h) => !isRegular(h))[0]!)).toBe(`poke ${(IDLE + 5).toString(16)}`);
    expect(idleBytes(c)).toEqual([255, 255, 255, 255, 255, 255]);
    m.keys!.down(KEYS.TAP!, { latch: true });
    await pass(500);
    await finished(m.disconnect());
    await pass(100);
    expect(idleBytes(c)).toEqual([255, 255, 255, 255, 255, 255]);
    c.mark();
    await pass(20_000);
    expect(hex(c)).toEqual([]);
  });

  it("a key held by another program: nothing is sent for it until its owner lets go of everything", async () => {
    const c = cable(), m = await kept(answered(c));
    c.sim.ram[IDLE + 2] = 0xf7; // key 20, STOP
    m.keys!.press(KEYS.PLAY!);
    await pass(500);
    expect(m.keys!.stuck).toEqual([KEYS.STOP]);
    expect(m.keys!.state().note?.text).toContain("STOP is held already");
    expect(c.sim.keyEvents.filter(([k]) => k === KEYS.PLAY)).toEqual([]);
    await finished(m.keys!.letGoOfEverything());
    expect(idleBytes(c)).toEqual([255, 255, 255, 255, 255, 255]);
    m.keys!.press(KEYS.PLAY!);
    await pass(1500);
    expect(c.sim.running()).toBe(true);
    expect(m.keys!.recent[0]).toMatchObject({ label: "PLAY", note: "the unit is playing" });
  });
});

describe("a long job", () => {
  it("nothing else goes out while it runs; the cable pulled ends it, and nothing goes on by itself", async () => {
    const c = cable(), stores = new MemoryStores(), m = await kept(answered(c, stores));
    let bytes = 0;
    const run = backUp(m.place!, { stop: new AbortController().signal, progress: (p) => void (bytes = p.status.bytes) });
    await until(() => bytes > 0x4000, "it runs");
    expect(m.link.holds).toBe("the sound ROM is being backed up");
    c.mark();
    m.keys!.press(KEYS.PAD1!);
    m.keys!.turn(2);
    expect(m.startDemo()).toBe(false);
    await finished(m.link.ports!.choose("input", null));
    expect(m.link.ports!.refused).toBe(true);
    expect(await finished(m.disconnect())).toBe(false);
    await pass(10_000);
    expect(hex(c).some(isRegular)).toBe(false);
    expect(c.sim.keyEvents).toEqual([]);
    c.unplug();
    expect(await finished(run)).toMatchObject({ end: "stopped" });
    c.mark();
    c.plug();
    await until(() => m.linked, "it is back");
    await pass(3000);
    const known = (h: string) => isRegular(h) || at(h) === `peek ${PRODUCT_BYTE.toString(16)}`;
    expect(hex(c).every(known)).toBe(true);
    expect((await stores.open("My SR-18").size("bank_00.part"))! % 0x4000).toBe(0);
    expect(TOTAL).toBe(32 << 20);
  });

  it("refused while another runs, and while the unit plays", async () => {
    const c = cable(), m = await kept(answered(c)), stop = new AbortController();
    const first = backUp(m.place!, { stop: stop.signal, progress: () => undefined });
    await pass(200);
    expect(await finished(backUp(m.place!, { stop: stop.signal, progress: () => undefined }))).toMatchObject({ end: "stopped", why: expect.stringContaining("being backed up") });
    stop.abort();
    expect((await finished(first)).end).toBe("paused");
    c.sim.setRunning(true);
    c.mark();
    expect(await finished(backUp(m.place!, { stop: new AbortController().signal, progress: () => undefined }))).toMatchObject({ end: "stopped", playing: true });
    expect(hex(c).filter((h) => !isRegular(h))).toEqual([]);
    expect(toHex(FLASHWRITE).length).toBeGreaterThan(1000);
  });
});

describe("two tabs", () => {
  it("the second sends nothing while the first has the unit, and has it as soon as the first lets go", async () => {
    const a = cable(), m = await kept(answered(a)), b = cable(), n = await kept(page(b));
    await pass(5000);
    expect(n.link.elsewhere).toBe(true);
    expect(hex(b)).toEqual([]);
    await finished(m.disconnect());
    await until(() => n.linked, "the second tab");
  });

  it("the page before version 2 at the same address: its steps and this page keep out of each other's way", async () => {
    // it takes this lock around each of its reads and for the whole of its long jobs (its src/ui/guards.ts)
    expect(UNIT_LOCK).toBe("sr18-unit");
    let end: () => void = () => undefined;
    void navigator.locks.request("sr18-unit", () => new Promise<void>((r) => (end = r)));
    const c = cable(), stores = new MemoryStores(), m = await kept(page(c, stores));
    await pass(5000);
    expect(hex(c)).toEqual([]); // it backs up, perhaps
    expect(await finished(removeBackup({ stores, label: "My SR-18" }, m.holdsFiles))).toBe("busy");
    end();
    await until(() => m.linked, "the lock");
    let got: unknown = "";
    await navigator.locks.request("sr18-unit", { ifAvailable: true }, async (l) => void (got = l));
    expect(got).toBeNull(); // the old page would say "busy" now
    expect(await finished(withFiles(async () => 1))).toBe("busy");
    expect(await finished(removeBackup({ stores, label: "My SR-18" }, m.holdsFiles))).toBe(true);
  });
});

describe("the Demo units", () => {
  it("all five; one on stock firmware answers nothing; each is found again as it was left", async () => {
    const { Model: M } = await import("../src/model"), m = new M({ stores: new MemoryStores() });
    open.push(m);
    for (const d of DEMOS) {
      expect(m.startDemo(d.id)).toBe(true);
      expect(m.stock).toBe(!!d.stock);
      await until(() => (d.stock ? m.gaveUp : d.id === "demo-error" ? m.strange : m.linked && !!m.face), d.id);
    }
    m.startDemo("demo-xr20");
    await until(() => !!m.found, "the XR20");
    expect(m.found).toMatchObject({ ok: true, id: { key: "xr20", warning: null } });
    m.startDemo("demo-v207");
    await until(() => m.linked, "A");
    m.keys!.press(KEYS.PLAY!);
    await pass(1000);
    expect(m.face?.running).toBe(true);
    m.powerCycleDemo("REC");
    expect(m.demoNow!.sim.screen()).toBe("Download Ready");
    await until(() => m.gaveUp || !m.linked, "in Download Ready it answers nothing");
    m.powerCycleDemo();
    await until(() => m.linked, "on again");
    // the kit's own button: the original firmware on it, and ours again
    m.demo(true);
    await until(() => m.gaveUp, "stock");
    expect(m.demoNow!.kind.id).toBe("demo-stock");
    m.demo(false);
    await until(() => m.linked, "V2.07");
    expect(m.label).toBe("Demo unit");
  });
});
