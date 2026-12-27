/**
 * Our firmware on, and the maker's back, over the kit's installer: on a Demo unit, and on a "real" one at the end of a
 * cable. What a send that breaks off leaves, also over a reload and in the browser's storage; and that nothing but the
 * update goes to a unit in Download Ready. The files are the page's own made-up ones, let through here by a mock of
 * the one gate that keeps them from a real unit (its own tests: loader.test.ts, and below).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEMO_STOCK_SHA256, demoStockFile, demoStockImage, demoV207Image } from "../src/loader/firmware";
import { UPDATE_MESSAGES } from "../src/loader/send";
import { SECTOR } from "../src/loader/download";
import { type FirmwareInstaller, imagesOf, landed } from "../src/install";
import { rebuild } from "../src/recovery";
import { sumsText } from "../src/rom/sums";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { demoRom, demoUnit, resetDemos } from "../src/demo";
import { markSoundsChanged, soundsChangedAt } from "../src/jobs/marks";
import { Model } from "../src/model";
import { type Cable, breath, finished, pass, pretendTime, until } from "./cable";
import { PING, answered, browser, cable, page } from "./pages";

const gate = vi.hoisted(() => ({ open: false }));
vi.mock("../src/loader/firmware", async (real) => {
  const m = await real<typeof import("../src/loader/firmware")>();
  return { ...m, refuseToSend: (b: Uint8Array, demo: boolean) => m.refuseToSend(b, demo || gate.open) };
});

let open: Model[] = [];
beforeEach(() => { pretendTime(); browser(); resetDemos(); open = []; gate.open = false; });
afterEach(async () => { for (const m of open) m.stop(); await breath(); vi.useRealTimers(); });
const kept = async (p: Promise<Model>) => { const m = await p; open.push(m); return m; };

/** Through the steps up to the one that finds the unit. */
async function upToFind(m: Model, way: "on" | "off", practice: boolean) {
  const f = m.install;
  f.begin(way, practice);
  f.next();
  f.walk.tick("risk", true);
  f.next();
  f.walk.tick("own", true);
  f.next();
  if (practice) await finished(f.choose(null));
  else f.images = await finished(f.route.pretendImages());
  f.next();
  if (way === "off" && practice) f.next(); // the sound ROM's check stands open: nothing to do there
  return f;
}
const blocks = (c: Cable) => c.sent.filter((s) => s.hex.startsWith("f000000e2d03"));
async function send(f: FirmwareInstaller, c: Cable) {
  c.sim.powerCycle("REC");
  await pass(2000);
  await finished(f.find());
  expect(f.found, f.said?.text).toBe(true);
  f.next();
  c.mark();
  return f.send();
}

describe("on a Demo unit", () => {
  it("stock 1.02, V2.07 on, checked by its own hashes, and back again", async () => {
    const m = await kept(Promise.resolve(new Model({ stores: new MemoryStores(), demoSpeed: 100 })));
    m.startDemo("demo-stock");
    await until(() => m.gaveUp, "it says nothing");
    let f = await upToFind(m, "on", true);
    await finished(f.find());
    f.next();
    await finished(f.send());
    expect(f.job.state).toEqual({ is: "done" });
    expect(m.demoNow!.sim.screen()).toMatch(/^Download \d+k/);
    m.powerCycleDemo();
    await until(() => m.linked, "V2.07");
    expect(m.stock).toBe(false);
    expect(m.demoNow!.sim.nor.read(0x20000, demoV207Image().length)).toEqual(demoV207Image());
    expect(await finished(landed(m.unit!, f.images!.on.bytes))).toMatchObject({ is: "whole" });
    // its loader misjudges an erase, as ours did once: the answer alone would say that all is well
    m.demoNow!.sim.misjudgeErase.add(0x40000);
    f = await upToFind(m, "on", true);
    await finished(f.find());
    f.next();
    await finished(f.send());
    m.powerCycleDemo();
    await until(() => m.linked, "V2.07 again");
    expect(await finished(landed(m.unit!, f.images!.on.bytes))).toMatchObject({ is: "torn", bad: [[0x40000, 0x20000, expect.any(Number), expect.any(Number)]] });
    f = await upToFind(m, "off", true);
    await finished(f.find());
    f.next();
    await finished(f.send());
    m.powerCycleDemo();
    await until(() => m.gaveUp, "stock again");
    expect(m.demoNow!.sim.nor.read(0x20000, demoStockImage().length)).toEqual(demoStockImage());
  });

  it("the pretend cable pulled half-way: it says so, and the next one is a whole one", async () => {
    const m = await kept(Promise.resolve(new Model({ stores: new MemoryStores(), demoSpeed: 100 })));
    const f = await upToFind(m, "on", true);
    f.pull = true;
    await finished(f.find());
    f.next();
    await finished(f.send());
    expect(f.job.state).toMatchObject({ is: "failed", written: true });
    f.again();
    await finished(f.find());
    f.next();
    await finished(f.send());
    expect(f.job.state).toEqual({ is: "done" });
    const u = demoUnit("demo-stock"); // with no unit connected it practises on this one
    u.powerCycle();
    expect(u.stock).toBe(false);
  });
});

describe("on a real unit", () => {
  it("only Alesis' file or V2.07: never the page's made-up one, nor anything else", async () => {
    await expect(imagesOf("x", demoStockFile())).rejects.toThrow(/made-up demo firmware/);
    await expect(imagesOf("x", Uint8Array.of(0xf0, 1, 0xf7))).rejects.toThrow(/neither Alesis/);
    const c = cable(), m = await kept(answered(c)), f = await upToFind(m, "on", false);
    await finished(send(f, c));
    expect(f.job.state).toMatchObject({ is: "failed", confirmed: 0, written: false });
    expect(c.sent).toEqual([]);
    expect(f.images!.off.sum).toBe(DEMO_STOCK_SHA256);
  });

  it("nothing beside the update, from the step that finds the unit until its owner says that it runs", async () => {
    gate.open = true;
    const c = cable(), m = await kept(answered(c)), f = await upToFind(m, "on", false);
    await pass(1000);
    c.mark();
    await pass(30_000);
    expect(c.sent).toEqual([]); // it stands at "find": the unit may be on its way into Download Ready
    await finished(send(f, c));
    expect(f.job.state).toEqual({ is: "done" });
    await pass(60_000);
    expect(c.sent.length).toBe(UPDATE_MESSAGES);
    expect(blocks(c).length).toBe(UPDATE_MESSAGES);
    expect(m.linked).toBe(false);
    f.next();
    await pass(10_000);
    expect(c.sent.length).toBe(UPDATE_MESSAGES); // still not a word
    c.sim.powerCycle();
    f.ask();
    m.expect();
    await until(() => m.linked, "it answers");
    expect(c.sent[UPDATE_MESSAGES]!.hex).toBe(PING);
    expect(await finished(landed(m.unit!, f.images!.on.bytes))).toMatchObject({ is: "whole" });
    expect(await finished(f.job.runs())).toBe(true);
  });

  it("the cable pulled: it ends there; the port back brings not a word; after the unit was off, all of it again", async () => {
    gate.open = true;
    const c = cable(), m = await kept(answered(c)), f = await upToFind(m, "on", false), run = send(f, c);
    await until(() => blocks(c).length === 700, "half-way");
    expect(m.link.powerOn).toBeTruthy();
    c.unplug();
    await finished(run);
    expect(f.job.state).toMatchObject({ is: "failed", written: true });
    const sent = c.sent.length;
    c.plug();
    await pass(30_000);
    expect(c.sent.length).toBe(sent);
    expect(f.mustGo).toBe(true);
    f.again();
    await finished(f.find());
    expect(f.found).toBe(false);
    expect(f.said?.text).toMatch(/Switch the unit off first/);
    f.wasOff();
    await finished(send(f, c));
    expect(f.job.state).toEqual({ is: "done" });
    expect(blocks(c).length).toBe(UPDATE_MESSAGES); // from the first message, never a part
    c.sim.powerCycle();
    expect(c.sim.nor.read(0x20000, 0x4ffd0)).toEqual(demoV207Image());
  });

  it("the page loaded again after a break: the unit still hears nothing before its owner has said that it was off", async () => {
    gate.open = true;
    const c = cable(), m = await kept(answered(c)), f = await upToFind(m, "on", false), run = send(f, c);
    await until(() => blocks(c).length === 50, "under way");
    f.job.stop(true);
    await finished(run);
    expect(f.job.state).toMatchObject({ is: "failed", stopped: true });
    expect(blocks(c).length).toBeLessThan(52);
    m.stop();
    c.mark();
    const n = await kept(page(c));
    await pass(30_000);
    expect(c.sent).toEqual([]);
    expect(n.install.mustGo).toBe(true);
    c.sim.powerCycle();
    n.install.wasOff();
    n.askAgain();
    await until(() => !!n.unit?.session.answer || n.gaveUp, "asked");
    expect(c.sent[0]!.hex).toBe(PING);
  });

  it("stock 1.02 only after the sound ROM's check, and that counts for this connection alone", async () => {
    gate.open = true;
    const c = cable(), m = await kept(answered(c)), f = await upToFind(m, "off", false);
    expect(f.walk.at).toBe("sounds");
    f.next();
    expect(f.walk.at).toBe("sounds");
    m.stockOk = true;
    c.unplug();
    c.plug();
    await until(() => m.linked, "it is back");
    expect(m.stockOk).toBe(false); // another unit may be there
    m.stockOk = true;
    markSoundsChanged({ label: "My SR-18" }); // a Drum Set written after the check
    f.next();
    expect(f.walk.at).toBe("sounds");
    markSoundsChanged({ label: "My SR-18" }, false);
    f.next();
    expect(f.walk.at).toBe("find");
  });
});

describe("a recovery", () => {
  async function backedUp(label: string, change: boolean) {
    const stores = new MemoryStores(), s = stores.open(label), rom = demoRom();
    for (let b = 0; b < 32; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
      if (b === 0 && change) bank[0x9fff0] = 0x12;
      await s.put(binName(b), bank);
    }
    await s.put(SUMS, new TextEncoder().encode(await sumsText(s)));
    return stores;
  }
  it("never from the Demo unit's backup into a real unit, whatever its name, nor from half a one", async () => {
    const c = cable(), m = await kept(answered(c, await finished(backedUp("My SR-18", false))));
    await expect(finished(rebuild(m.place!, 0x480000))).rejects.toThrow(/Demo unit's backup/);
    m.setLabel("Another");
    await expect(finished(rebuild(m.place!, 0x480000))).rejects.toThrow(/Not built: No ROM backup/);
  });
  it("given up while the backup is looked at once more: that sector doesn't go out, and another one can't be begun over it", async () => {
    const stores = await finished(backedUp("My SR-18", true)), c = cable(), m = await kept(answered(c, stores)), r = m.recovery;
    const one = await finished(rebuild(m.place!, 0x80000)), two = await finished(rebuild(m.place!, 0x480000));
    expect(r.begin(m.place!, one)).toBe(true);
    c.sim.powerCycle("REC"); await pass(1000); c.mark();
    const going = r.send(one, null);
    expect(r.looking).toBe(true);
    r.end();
    expect([r.begin(m.place!, two), r.said]).toEqual([false, expect.stringContaining("Not now")]);
    await finished(going); await pass(3000);
    expect([blocks(c).length, r.looking]).toEqual([0, false]);
    expect(r.begin(m.place!, two)).toBe(true); // and now it can
    r.end();
  });
  it("broken off, then whole; the unit marked as changed; nothing else sent meanwhile", async () => {
    const c = cable(), m = await kept(answered(c, await finished(backedUp("My SR-18", true)))), r = m.recovery;
    const made = await finished(rebuild(m.place!, 0x80000));
    c.sim.writeNor(0x80000, new Uint8Array(SECTOR).fill(0xff));
    expect(r.begin(m.place!, made)).toBe(true);
    expect(m.install.find).toBeTypeOf("function");
    expect(soundsChangedAt({ label: "My SR-18" })).toBeTruthy();
    await pass(1000);
    c.sim.powerCycle("REC");
    c.mark();
    const run = r.send(made, null);
    await until(() => blocks(c).length === 100, "under way");
    c.unplug();
    await finished(run);
    expect(r.job.state).toMatchObject({ is: "failed", written: true });
    const n = c.sent.length;
    c.plug();
    await pass(20_000);
    expect(c.sent.length).toBe(n);
    await finished(r.send(made, null)); // not before it was off
    expect(c.sent.length).toBe(n);
    c.sim.powerCycle("REC");
    r.wasOff();
    c.mark();
    await finished(r.send(made, null));
    expect(r.job.state).toEqual({ is: "done" });
    expect(c.sent.length).toBe(683);
    c.sim.powerCycle();
    r.end();
    await until(() => m.linked, "it runs again");
    const want = demoRom().slice(0x80000, 0x80000 + SECTOR);
    want[0x1fff0] = 0x12;
    expect(c.sim.nor.read(0x80000, SECTOR)).toEqual(want);
  });
});
