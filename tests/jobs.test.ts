/** The long jobs at the unit, over the page's own session: what they refuse, what a stop leaves, and going on. The bytes themselves are held to the old
 *  page's in tests/golden. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demoDump, demoRom, resetDemos } from "../src/demo";
import { wavBytes } from "../src/formats/wav";
import { setChannel, changesLeft, readChannels, unitWasOff } from "../src/jobs/channels";
import { savedBuilds } from "../src/jobs/builds";
import { fromBackup, fromUnit } from "../src/jobs/library";
import { markSoundsChanged } from "../src/jobs/marks";
import { compare, lookAtUnit, offerPutBackAnyway, putBack, unfinished, writeDrumSet } from "../src/jobs/soundrom";
import { checkStock, mayOverride, stockGate } from "../src/jobs/stock";
import { capture, checkUserBackup, restoreUser } from "../src/jobs/usermemory";
import { importBackup, writeSums } from "../src/jobs/backup";
import type { Place } from "../src/jobs/job";
import { Model } from "../src/model";
import { buildBank } from "../src/plan/bank";
import { BANK_BYTES, DumpReader, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { type Cable, breath, finished, pass, pretendTime, until } from "./cable";
import { answered, page, browser, cable } from "./pages";

let open: Model[] = [];
beforeEach(() => { pretendTime(); browser(); resetDemos(); open = []; unitWasOff(null); });
afterEach(async () => { for (const m of open) m.stop(); await breath(); vi.useRealTimers(); });
const none = () => undefined, never = () => new AbortController().signal;
const syx = (ms = demoDump()) => new Uint8Array(Buffer.concat(ms));

/** The Demo unit A, with a whole backup of it, and a Drum Set of two samples. */
async function demo() {
  const stores = new MemoryStores(), s = stores.open("Demo unit"), rom = demoRom();
  for (let b = 0; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
    await s.put(binName(b), bank);
  }
  await finished(writeSums({ stores, label: "Demo unit" }, false));
  expect(new TextDecoder().decode(await s.read(SUMS))).toBe(await sumsText(s));
  const m = new Model({ stores });
  open.push(m);
  m.startDemo("demo-v207");
  await until(() => !!m.face, "the Demo unit");
  const { read } = await DumpReader.open(s), wav = (n: number) => { const p = new Uint8Array(2 * n).map((_, i) => (i * 13) & 0xff); return wavBytes(p, 22050, 1, 16); };
  const build = await finished(buildBank(read, new Map([[1, { source: "pads/kick.wav", bytes: wav(3000) }], [2, { source: "pads/hat.wav", bytes: wav(1200) }]]), { kit: 5, name: "MINE", override: new Map() }, "bank"));
  return { m, stores, s, read, place: m.place as Place, sim: m.demoNow!.sim, job: { label: "bank", files: build.files } };
}

describe("a Drum Set", () => {
  it("stopped in the middle, it is run again from its journal; then the unit is as if it had never been stopped", async () => {
    const { place, sim, job, s, read } = await demo(), stop = new AbortController();
    let sectors = 0;
    const end = await finished(writeDrumSet(place, job, { stop: stop.signal, tell: (x) => void (x.step === "sectors" && ++sectors === 3 && stop.abort()) }));
    expect(end).toMatchObject({ end: "stopped" });
    expect("part" in end && end.part.length).toBe(1);
    const left = await unfinished(place);
    expect(left?.part).toEqual("part" in end ? end.part : []);
    expect((await finished(savedBuilds(s, read))).map((b) => b.sha)).toEqual([left?.journal.build]); // what it was writing is kept, for a page loaded again
    expect(await finished(lookAtUnit(place, job))).toMatchObject({ ok: true });
    expect(await finished(writeDrumSet(place, job, { stop: never(), tell: none }))).toMatchObject({ end: "done" });
    expect(await unfinished(place)).toBeNull();
    expect(sim.violations).toEqual([]);
    sim.powerCycle();
    expect([...sim.userFiles().keys()].length).toBeGreaterThan(0);
    // and the factory sounds again
    const report = await finished(compare(place, { stop: never(), tell: none }));
    if (report.end !== "report") throw new Error(report.why);
    expect(await finished(putBack(place, report.bad, { stop: never(), tell: none }))).toEqual({ end: "done", written: report.bad.length });
    expect(await finished(compare(place, { stop: never(), tell: none }))).toEqual({ end: "report", bad: [] });
    expect(Buffer.compare(sim.nor.read(0, 0x400000), Buffer.concat([demoRom(), new Uint8Array(0x400000).fill(0xff)]).subarray(0, 0x400000))).toBe(0);
  });

  it("the unit starts playing in the middle: it stops before the next sector; from the start: nothing is written", async () => {
    const { place, sim, job } = await demo();
    let n = 0;
    const end = await finished(writeDrumSet(place, job, { stop: never(), tell: (x) => void (x.step === "sectors" && ++n === 2 && sim.setRunning(true)) }));
    expect(end).toMatchObject({ end: "failed", why: expect.stringContaining("started playing") });
    expect(await finished(writeDrumSet(place, job, { stop: never(), tell: none }))).toMatchObject({ end: "refused", why: expect.stringContaining("Nothing written") });
    sim.setRunning(false);
    expect(await finished(writeDrumSet(place, job, { stop: never(), tell: none }))).toMatchObject({ end: "done" });
  });

  it("without a whole backup, or with a damaged one: nothing goes to the unit", async () => {
    const { place, sim, job, s } = await demo(), bank = await s.read(binName(4));
    bank[77] = 1;
    await s.put(binName(4), bank);
    const calls = sim.poked.length;
    expect(await finished(writeDrumSet(place, job, { stop: never(), tell: none }))).toMatchObject({ end: "refused", why: expect.stringContaining("checksums") });
    expect(await finished(compare(place, { stop: never(), tell: none }))).toMatchObject({ end: "refused" });
    expect(sim.poked.length).toBe(calls);
  });
});

describe("putting back sectors that no build explains", () => {
  it("is offered only where it can write nothing but factory bytes", () => {
    expect(offerPutBackAnyway([1, 2], [1], [1])).toBe(true);
    expect(offerPutBackAnyway([1, 2], [1, 2], [1])).toBe(false); // the backup's 2 isn't factory
    expect(offerPutBackAnyway([1], [1, 2], [1, 2])).toBe(false); // 2 wasn't in the report
    expect(offerPutBackAnyway([1, 2], [], [1, 2])).toBe(false);
    expect(offerPutBackAnyway(Array.from({ length: 126 }, (_, i) => i), [1], [1])).toBe(false); // half of it differs: another sound ROM
  });
  it("refused, and then exactly those, once its owner has said so", async () => {
    const { place, sim } = await demo();
    sim.writeNor(0x1c0010, [0x00]);
    sim.writeNor(0x2a0020, [0x11]);
    const bad = [0x1c0000, 0x2a0000], no = await finished(putBack(place, bad, { stop: never(), tell: none }));
    expect(no).toMatchObject({ end: "refused", sectors: bad, stock: bad });
    expect(sim.nor.read(0x2a0020, 1)[0]).toBe(0x11);
    expect(await finished(putBack(place, bad, { stop: never(), tell: none }, bad))).toEqual({ end: "done", written: 2 });
    expect(sim.nor.read(0x2a0020, 1)[0]).toBe(0xff);
  });
});

describe("before going back to stock 1.02", () => {
  it("factory: yes. One sound changed: no, whatever is typed, until it was put back and checked", async () => {
    const { place, sim, m } = await demo();
    const ok = await finished(checkStock(place, { progress: none }));
    expect(stockGate(place, ok, true, "")).toBe("factory");
    const b = sim.nor.read(0x90040, 1)[0]!;
    sim.writeNor(0x90040, [b ^ 0x5a]);
    const no = await finished(checkStock(place, { progress: none }));
    expect(no).toMatchObject({ is: "checked", rep: { matches: false, unknown: false, differ: [0x80000] } });
    expect(stockGate(place, no, false, "STOCK")).toBeNull();
    // an unknown sound ROM now, or a silent unit: no way round it either, since the page knows
    const other = await finished(checkStock(place, { builtIn: true, progress: none }));
    expect(other).toMatchObject({ rep: { unknown: true } });
    expect(mayOverride(place, other, false)).toBe(false);
    m.powerCycleDemo("REC");
    await until(() => m.gaveUp || !m.linked, "in Download Ready");
    const silent = await finished(checkStock(m.place!, { progress: none }));
    expect(silent).toEqual({ is: "silent", error: false });
    expect(stockGate(place, silent, false, "yes")).toBeNull();
    m.powerCycleDemo();
    await until(() => m.linked, "on again");
    sim.writeNor(0x90040, [b]);
    expect(stockGate(place, await finished(checkStock(m.place!, { progress: none })), true, "")).toBe("factory");
    expect(stockGate(place, silent, false, "yes")).toBe("silent");
    expect(stockGate(place, other, false, " stock ")).toBe("override");
    expect(stockGate(place, other, true, "STOCK")).toBeNull(); // there is a backup of this unit to compare with
    markSoundsChanged(place);
    expect(stockGate(place, other, false, "STOCK")).toBeNull();
  });
});

describe("the user memory", () => {
  it("a file that isn't one is refused in words; a dump cut off by the cable isn't kept", async () => {
    expect(checkUserBackup("junk.syx", Uint8Array.of(0xf0, 1, 2, 3, 0xf7))).toMatchObject({ refused: expect.stringContaining("junk.syx isn't a saved copy") });
    const all = demoDump();
    expect(checkUserBackup("half.syx", syx(all.slice(0, -2)))).toHaveProperty("refused");
    const c = cable(), m = await answered(c);
    open.push(m);
    const got = capture(m.unit!, never());
    await pass(500);
    c.sim.sendOutMidi(all.slice(0, 2));
    await pass(500);
    c.unplug();
    await expect(finished(got)).rejects.toThrow(/isn't whole/);
    c.plug();
    await until(() => m.linked, "back");
    const stop = new AbortController(), again = capture(m.unit!, stop.signal);
    await pass(100);
    expect(m.link.holds).toMatch(/listening/);
    stop.abort();
    expect(await finished(again)).toBeNull();
    expect(m.link.holds).toBeNull();
  });
  it("a unit on stock firmware sends its dump too: the page listens, and sends it nothing, not even a ping", async () => {
    const c = cable({ os: "1.02" }), m = await page(c);
    open.push(m);
    await until(() => m.gaveUp, "it says nothing");
    c.mark();
    const got = capture(m.unit!, never());
    await pass(2000);
    expect(m.link.holds).toMatch(/listening/);
    c.sim.sendOutMidi(demoDump());
    expect(await finished(got)).toMatchObject({ complete: true });
    await pass(20_000);
    expect(c.sent).toEqual([]);
    expect(m.link.holds).toBeNull();
  });
  it("a playing unit isn't written to", async () => {
    const c = cable(), m = await answered(c), b = checkUserBackup("mine.syx", syx());
    open.push(m);
    if ("refused" in b) throw new Error(b.refused);
    c.sim.setRunning(true);
    expect(await finished(restoreUser(m.place!, b, none))).toMatchObject({ end: "refused", why: expect.stringContaining("Press STOP") });
    expect(c.sim.sf.every((x) => x === 0xff)).toBe(true);
  });
});

describe("the lists of sounds", () => {
  it("from the backup, from the unit; not while it plays; and half a backup says so", async () => {
    const { place, sim, stores, s, m } = await demo();
    const a = await finished(fromBackup(place)), b = await finished(fromUnit(m.unit!, { stop: never(), progress: none }));
    if (!("library" in a) || !("library" in b)) throw new Error("no lists");
    expect(b.library.sounds.map((x) => x.name)).toEqual(a.library.sounds.map((x) => x.name));
    const one = a.library.samples[0]!;
    expect((await finished(b.library.pcm(one)))[1]).toEqual((await finished(a.library.pcm(one)))[1]);
    sim.setRunning(true);
    await expect(finished(b.library.pcm(one))).rejects.toThrow(/playing/);
    expect(await finished(fromUnit(m.unit!, { stop: never(), progress: none }))).toMatchObject({ playing: true });
    for (let k = 0; k < 32; k++) await s.remove(binName(k));
    expect(await finished(fromBackup({ stores, label: "Demo unit" }))).toHaveProperty("why");
  });
  it("a wrong folder is refused, and what is there stays", async () => {
    const { stores, s } = await demo(), was = await s.read(SUMS);
    const r = await finished(importBackup({ stores, label: "Demo unit" }, false, [{ name: "bank_00.bin", bytes: async () => new Uint8Array(BANK_BYTES) }]));
    expect(r).toMatchObject({ ok: false, why: expect.stringContaining("Choose a folder with all 32 banks") });
    expect(await s.read(SUMS)).toEqual(was);
  });
});

describe("the layers' channels", () => {
  it("read, one changed and read back; five changes at most, also for a page loaded again, until the unit was off", async () => {
    const run = async (c: Cable) => { const m = await answered(c); open.push(m); return m; };
    const c = cable(), m = await run(c);
    expect(await finished(readChannels(m.unit!))).toEqual({ drums: 10, perc: 10, bass: 1 });
    for (let i = 1; i <= 5; i++) await finished(setChannel(m.unit!, "Interface", "bass", i));
    m.stop();
    const n = await run(c);
    expect(n.unit!.driver.pokesSinceCall).toBe(0);
    expect(changesLeft(n.unit!, "Interface")).toBe(0);
    await expect(finished(setChannel(n.unit!, "Interface", "bass", 9))).rejects.toThrow();
    expect((await finished(readChannels(n.unit!))).bass).toBe(5);
    unitWasOff("Interface");
    expect(await finished(setChannel(n.unit!, "Interface", "bass", 0))).toBe(0);
  });
});
