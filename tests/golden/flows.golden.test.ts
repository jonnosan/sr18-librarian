// @vitest-environment happy-dom
/**
 * Whole flows, as an owner goes through them: the old page itself, mounted and clicked, beside the new page's model, each
 * with a real unit's connection to a simulated one at the end of a cable. What each sends from the click to the end is
 * the same, message for message, also when it is stopped and gone on with, and when an answer is lost or late.
 *
 * Only the panel's regular reading and the pings between jobs are left out of the comparison, before a flow begins and
 * after it ends: when they fall is chance on both pages. Inside a flow every message counts.
 */
import { h, render } from "preact"; // the build has one Preact, for the old page too
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryStores, BANK_BYTES, SUMS, binName, partName } from "../../src/rom/dumpstore";
import { sumsText } from "../../src/rom/sums";
import { demoDump, demoRom } from "../../src/demo";
import { wavBytes } from "../../src/formats/wav";
import { DumpReader } from "../../src/rom/dumpstore";
import { buildBank } from "../../src/plan/bank";
import { backUp, type BackupEnd } from "../../src/jobs/backup";
import { compare, lookAtUnit, putBack, writeDrumSet } from "../../src/jobs/soundrom";
import { checkStock, stockGate } from "../../src/jobs/stock";
import { capture, checkUserBackup, restoreUser } from "../../src/jobs/usermemory";
import { fromUnit } from "../../src/jobs/library";
import type { Place } from "../../src/jobs/job";
import { landed } from "../../src/install";
import { rebuild } from "../../src/recovery";
import { Model } from "../../src/model";
import { InstallJournal } from "../../src/write/journal";
import { type Stub, V1, V2 } from "../../src/write/stub";
import { Cable, type Fault, breath, finished, isRegular, pass, pretendTime, until } from "../cable";
import { OLD, UPDATE, old, updateFile } from "./old";

const LABEL = "My SR-18";
beforeEach(() => {
  pretendTime();
  localStorage.clear();
  location.hash = "";
});
let endOld: (() => void) | null = null;
afterEach(() => {
  endOld?.();
  endOld = null;
  delete (navigator as unknown as Record<string, unknown>).requestMIDIAccess;
  vi.useRealTimers();
});

/** A sound ROM of our own that isn't the Demo unit's: its backup may be written to a real unit. */
const ROM = (() => {
  const r = Uint8Array.from(demoRom());
  r[0x9fff0] = 0x12;
  return r;
})();
const cable = () => {
  const c = new Cable();
  c.counts = "jobs";
  c.sim.writeNor(0, ROM);
  c.sim.powerCycle();
  return c;
};
async function backedUp(banks = 32): Promise<MemoryStores> {
  const stores = new MemoryStores(), store = stores.open(LABEL);
  for (let b = 32 - banks; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(ROM.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
    await store.put(binName(b), bank);
  }
  if (banks === 32) await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
  return stores;
}

// ---- the old page, by hand
async function oldPage(c: Cable, stores: MemoryStores) {
  const { App } = await old("ui/App.tsx");
  const root = document.createElement("div");
  document.body.append(root);
  history.replaceState(null, "", location.pathname);
  (navigator as unknown as Record<string, unknown>).requestMIDIAccess = async () => c.access;
  render(h(App, { stores }), root);
  endOld = () => (render(null, root), root.remove());
  const text = () => root.textContent ?? "";
  const tail = () => (root.querySelector("main")?.textContent ?? "").slice(-900);
  const says = (t: string | RegExp) => until(() => (typeof t === "string" ? text().includes(t) : t.test(text())), `"${t}"; the page ends: ${tail()}`, 400_000);
  const find = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(t)) as HTMLButtonElement | undefined;
  const click = async (t: string) => {
    await until(() => !!find(t) && !find(t)!.disabled, `the button "${t}"; the page ends: ${tail()}`, 400_000);
    find(t)!.click();
  };
  const tick = async (t: string) => {
    const box = () => [...root.querySelectorAll("label")].find((l) => l.textContent?.includes(t))?.querySelector("input") as HTMLInputElement | undefined;
    await until(() => !!box(), `the box "${t}"; the page ends: ${tail()}`, 400_000);
    box()!.click();
    await pass(60);
  };
  const type = async (label: string, v: string) => {
    const el = root.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await pass(60);
  };
  const file = async (label: string | null, name: string, bytes: Uint8Array) => {
    const el = root.querySelector(label ? `[aria-label="${label}"]` : "input[type=file]") as HTMLInputElement;
    Object.defineProperty(el, "files", { value: [new File([bytes as BlobPart], name)], configurable: true });
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await pass(60);
  };
  await click("Connect");
  for (const [side, id] of [["in", "in1"], ["out", "out1"]] as const) {
    const sel = () => root.querySelector(`select[aria-label='MIDI ${side}']`) as HTMLSelectElement | null;
    await until(() => [...(sel()?.options ?? [])].some((o) => o.value === id), "the ports");
    sel()!.value = id;
    sel()!.dispatchEvent(new Event("change", { bubbles: true }));
    await pass(20);
  }
  const mark = async (label: string) => {
    const box = () => root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement | null;
    await until(() => !!box(), `the box "${label}"; the page ends: ${tail()}`, 40_000);
    box()!.click();
    await pass(60);
  };
  const tab = (t: string) => click(t).then(() => pass(100));
  return { root, text, says, click, tick, mark, type, file, tab };
}
// ---- the new one
async function newPage(c: Cable, stores: MemoryStores) {
  const m = new Model({ midi: async () => c.access as never, stores });
  await finished(m.connect());
  await m.link.ports!.choose("input", "in1");
  await m.link.ports!.choose("output", "out1");
  await until(() => !!m.found && !!m.face, "the new page's unit"); // asked who it is, and read once
  return { m, place: m.place as Place };
}

/** What a flow sent, without the regular reading around it. */
const flow = (c: Cable) => {
  const hex = c.sent.map((s) => s.hex);
  let a = 0, b = hex.length;
  while (a < b && isRegular(hex[a]!)) a++;
  while (b > a && isRegular(hex[b - 1]!)) b--;
  return hex.slice(a, b);
};
/** Every message of the new page's flow, in its order, is the old page's. In a few flows the old page's status strip went on reading the panel in
 *  between (it didn't know that something ran): those, and nothing else, it may have more. */
function same(a: Cable, b: Cable, say = "", strip = false) {
  const x = flow(a), y = flow(b);
  expect(x.length, `${say}: the old page sent something`).toBeGreaterThan(0);
  let i = 0;
  y.forEach((h, k) => {
    while (strip && i < x.length && x[i] !== h && isRegular(x[i]!)) i++;
    if (x[i] !== h) throw new Error(`${say}: message ${i} of ${x.length} (${k} of ${y.length}): the old page ${x[i]}, the new ${h}; before it ${x.slice(Math.max(0, i - 3), i).join(" ")}`);
    i++;
  });
  expect(x.slice(i).filter((h) => !strip || !isRegular(h)), say).toEqual([]);
}
const alike = (x: Uint8Array, y: Uint8Array) => x.length === y.length && x.every((b, i) => b === y[i]);
const factory = (a: number, n: number) => cable().sim.nor.read(a, n);
const never = () => new AbortController().signal;
const nothing = () => undefined;

describe.skipIf(!OLD)("the ROM backup", () => {
  it("a stretch, a pause, going on; an answer lost or late; the port pulled: the same bytes sent, and the same file", async () => {
    const cases: { say: string; faults: Record<number, Fault>; pull?: boolean }[] = [
      { say: "whole", faults: {} }, { say: "a lost answer", faults: { 900: "lost" } }, { say: "a late answer", faults: { 1200: "late" } }, { say: "pulled", faults: {}, pull: true },
    ];
    for (const { say, faults, pull } of cases) {
      const PIECES = 11, size = async (s: MemoryStores) => (await s.open(LABEL).size(partName(1))) ?? 0; // over a sector's end, with its check
      // the old page: bank 0 is in already
      const kept = async () => {
        const s = await backedUp(0), rom = ROM.slice(0, BANK_BYTES);
        await s.open(LABEL).put(binName(0), rom);
        return s;
      };
      const a = cable(), as = await kept(), p = await oldPage(a, as);
      await p.click("Check unit");
      await p.says("SR-18 on V2.07");
      await p.tab("Backup & restore");
      await p.says("1.0 / 32 MB");
      a.mark(faults);
      await p.click("Resume the backup");
      let had = 0;
      const more = async (s: MemoryStores, n: number) => {
        let done = false;
        while (!done) {
          await until((() => { let i = 0; return () => ++i > 40; })());
          had = await size(s);
          done = had >= n * 0x4000;
        }
      };
      const brokeA = Object.keys(faults).length > 0;
      if (!brokeA) {
        await more(as, PIECES);
        if (pull) (a.unplug(), await pass(3000));
        else await p.click("Pause");
      }
      await until(() => /Paused|carry on from there/.test(p.text()) || !!pull, `the old backup ends: ${p.text().slice(-500)}`);
      const wasFirst = flow(a), wasFile = await as.open(LABEL).read(partName(1));
      if (pull) (a.plug(), await p.says("SR-18 on V2.07"));
      a.mark();
      await p.click("Resume the backup");
      await more(as, wasFile.length / 0x4000 + 3);
      await p.click("Pause");
      await p.says("Paused");
      const wasAgain = flow(a), wasWhole = await as.open(LABEL).read(partName(1));
      endOld?.();

      const b = cable(), bs = await kept(), { m, place } = await newPage(b, bs);
      b.mark(faults);
      const run = (upTo: number, pulled = false) => {
        const stop = new AbortController();
        let pieces = 0;
        return finished<BackupEnd>(backUp(place, {
          stop: stop.signal,
          progress: (q) => {
            void pieces++;
            if ((q.status.banks[1]?.bytes ?? 0) >= upTo) pulled ? b.unplug() : stop.abort();
          },
        }));
      };
      const first = await run(brokeA ? Infinity : wasFile.length, pull);
      expect(first.end, say).toBe(brokeA || pull ? "stopped" : "paused");
      if (pull) (await pass(3000), b.plug(), await until(() => m.linked && !!m.found, "the unit back"));
      const nowFirst = flow(b), nowFile = await bs.open(LABEL).read(partName(1));
      b.mark();
      expect((await run(wasWhole.length)).end, say).toBe("paused");
      const nowAgain = flow(b), nowWhole = await bs.open(LABEL).read(partName(1));
      m.stop();
      // the clicks fall a piece apart at most: what both did is the same up to where the shorter one stopped
      const together = (x: string[], y: string[], what: string) => {
        const n = Math.min(x.length, y.length) - 80;
        expect(n, `${say}: ${what}`).toBeGreaterThan(500);
        const at = x.slice(0, n).findIndex((h, i) => h !== y[i]);
        if (at >= 0) throw new Error(`${say}: ${what}: message ${at}: the old page ${x[at]}, the new ${y[at]}`);
      };
      if (brokeA) expect(nowFirst, say).toEqual(wasFirst);
      else together(wasFirst, nowFirst, "the first stretch");
      if (nowFile.length === wasFile.length) together(wasAgain, nowAgain, "going on");
      else throw new Error(`${say}: the old page stopped at ${wasFile.length} bytes, the new at ${nowFile.length}`);
      const n = Math.min(wasWhole.length, nowWhole.length);
      expect(nowWhole.subarray(0, n), say).toEqual(wasWhole.subarray(0, n));
      expect(nowWhole.subarray(0, n), say).toEqual(ROM.slice(BANK_BYTES, BANK_BYTES + n));
    }
  }, 240_000);
});

const wav = (name: string, frames: number, seed = 0) => {
  const pcm = new Uint8Array(2 * frames);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 13 + frames + seed) & 0xff;
  return { name, bytes: wavBytes(pcm, 22050, 1, 16) };
};
/** The write of one kick on pad 1, then the factory sounds put back, on both pages; `faults` in the write. */
async function drumSet(faults: Record<number, Fault>, v2: boolean) {
  const kick = wav("a_kick.wav", 3000), a = cable(), as = await backedUp(), p = await oldPage(a, as);
  await p.click("Check unit");
  await p.says("SR-18 on V2.07");
  await p.tab("Drum Sets");
  await p.says("4a. Pads");
  await p.file("Add WAVs", kick.name, kick.bytes);
  await p.says("1 sample,");
  await p.tick("Skip: I don't need");
  if (v2) await p.tick(", absolute offsets");
  a.mark();
  await p.click("Check the unit is ready to write");
  await p.says("✓ V2.07, stopped");
  const looked = snapshot(a);
  await p.tick("I have unplugged every other MIDI source");
  await p.type("Type ERASE", "ERASE");
  a.mark(faults);
  await p.click("Write to the SR-18");
  const ends = /Written and checked|Power-cycle|may be part-written|Run it again|✗/;
  await pass(500);
  await until(() => !/Writing the sound|Checking the unit…|Checking the ROM|User memory \d|sector \d+ of \d+ \(bank \d+\)…/.test(p.text()) && ends.test(p.text()) && as.open(LABEL).files.has("install-journal.json") && flow(a).length > 100 && idle(a), `the old write ends: ${p.text().slice(-900)}`);
  const wasWrite = { c: snapshot(a), nor: a.sim.nor.read(0x80000, 0x200000), sf: Uint8Array.from(a.sim.sf), journal: await new InstallJournal(as.open(LABEL)).load() };
  return { a, as, p, looked, wasWrite, kick };
}
/** Nothing but the regular reading for the last second. */
function idle(c: Cable): boolean {
  const last = c.sent.filter((s) => !isRegular(s.hex)).at(-1);
  return !!last && performance.now() - last.t > 4500;
}
const snapshot = (c: Cable) => ({ sent: [...c.sent] }) as Cable;

describe.skipIf(!OLD)("the sound ROM", () => {
  it("a Drum Set: the look at the unit, the write, the factory sounds compared and put back", async () => {
    for (const [faults, stub] of [[{}, V1], [{}, V2], [{ 700: "lost" }, V1], [{ 1800: "late" }, V1]] as [Record<number, Fault>, Stub][]) {
      const say = `drum set, writer v${stub.version} ${JSON.stringify(faults)}`, fine = !Object.keys(faults).length;
      const { a, as, p, looked, wasWrite, kick } = await drumSet(faults, stub === V2);
      const b = cable(), bs = await backedUp(), { m, place } = await newPage(b, bs);
      const read = (await DumpReader.open(bs.open(LABEL))).read;
      const build = await finished(buildBank(read, new Map([[1, { source: `pads/${kick.name}`, bytes: kick.bytes }]]), { kit: 0, name: "BANK", override: new Map() }, "bank"));
      const job = { label: "bank", files: build.files };
      b.mark();
      expect(await finished(lookAtUnit(place, job, stub)), say).toMatchObject({ ok: true, toc: "factory" });
      same(looked, b, say, true);
      b.mark(faults);
      const end = await finished(writeDrumSet(place, job, { tell: nothing, stop: never(), stub }));
      expect(end.end, say).toBe(fine ? "done" : "failed");
      same(wasWrite.c, b, say);
      expect(alike(b.sim.nor.read(0x80000, 0x200000), wasWrite.nor), say).toBe(true);
      expect(alike(b.sim.sf, wasWrite.sf), say).toBe(true);
      const j = await new InstallJournal(bs.open(LABEL)).load();
      expect(j?.sectors, say).toEqual(wasWrite.journal?.sectors);
      expect(!!j?.restored, say).toBe(fine);
      if (fine) {
        // the factory sounds back
        await p.tab("Backup & restore");
        await p.says("Compare with my backup");
        if (stub === V2) await p.tick(", absolute offsets");
        a.mark();
        await p.click("Compare with my backup");
        await p.says(/\d+ sectors? differs? from your backup/);
        const compared = snapshot(a);
        await p.tick("Every other MIDI source is unplugged from the SR-18, and it stays stopped");
        a.mark();
        await p.click("Put back the factory sectors");
        await p.says("put back. Power-cycle");
        b.mark();
        const report = await finished(compare(place, { tell: nothing, stop: never(), stub }));
        if (report.end !== "report") throw new Error(JSON.stringify(report));
        same(compared, b, "the comparison", true);
        b.mark();
        expect(await finished(putBack(place, report.bad, { tell: nothing, stop: never(), stub }))).toMatchObject({ end: "done", written: report.bad.length });
        same(a, b, "putting back", true);
        expect(alike(b.sim.nor.read(0x80000, 0x200000), factory(0x80000, 0x200000))).toBe(true);
        expect(alike(a.sim.nor.read(0x80000, 0x200000), factory(0x80000, 0x200000))).toBe(true);
      } else {
        // run again: from the journal, to the end
        a.mark();
        b.mark();
        expect(await finished(writeDrumSet(place, job, { tell: nothing, stop: never(), stub })), say).toMatchObject({ end: "done" });
        expect(b.sim.violations, say).toEqual([]);
        expect((await new InstallJournal(bs.open(LABEL)).load())?.restored, say).toBeTruthy();
      }
      expect(as.open(LABEL).files.size).toBeGreaterThan(33);
      m.stop();
      endOld?.();
    }
  }, 240_000);

  it("the backup of another unit, or a changed one: nothing is written, on either page", async () => {
    const a = cable(), as = await backedUp(), p = await oldPage(a, as);
    a.sim.writeNor(0x1c0010, [0x00]);
    await p.click("Check unit");
    await p.says("SR-18 on V2.07");
    await p.tab("Backup & restore");
    await p.says("Compare with my backup");
    await p.click("Compare with my backup");
    await p.says("1 sector differs from your backup");
    await p.tick("Every other MIDI source is unplugged from the SR-18, and it stays stopped");
    a.mark();
    await p.click("Put back the factory sectors");
    await p.says("from every build this browser knows");
    const b = cable(), bs = await backedUp(), { m, place } = await newPage(b, bs);
    b.sim.writeNor(0x1c0010, [0x00]);
    b.mark();
    expect(await finished(putBack(place, [0x1c0000], { tell: nothing, stop: never() }))).toMatchObject({ end: "refused", sectors: [0x1c0000], stock: [] });
    same(a, b, "refused", true); // the old page's status strip may still ask for the run flag in between
    expect(alike(b.sim.nor.read(0x1c0000, 0x20000), a.sim.nor.read(0x1c0000, 0x20000))).toBe(true);
    m.stop();
  }, 120_000);

  it("the lists of sounds read from the unit itself", async () => {
    const a = cable(), p = await oldPage(a, new MemoryStores());
    await p.click("Check unit");
    await p.says("SR-18 on V2.07");
    await p.tab("Sounds");
    a.mark();
    const live = [...p.root.querySelectorAll("button")].find((b) => /unit/i.test(b.textContent ?? "") && b.closest("main")) as HTMLButtonElement;
    live.click();
    await until(() => idle(a), `the old lists: ${p.text().slice(-400)}`);
    const b = cable(), { m, place } = await newPage(b, new MemoryStores());
    b.mark();
    const got = await finished(fromUnit(place.unit, { stop: never(), progress: nothing }));
    expect("library" in got && got.library.samples.length).toBe(14);
    expect(flow(b).length).toBeGreaterThan(200);
    // the run flag is asked once a second, by the clock: where that falls among the reads is chance
    const reads = (c: Cable) => c.sent.map((x) => x.hex).filter((x) => !isRegular(x));
    expect(reads(b)).toEqual(reads(a));
    expect(b.sent.filter((x) => x.hex === "f000000e2d0801545c0b02000100f7").length).toBeGreaterThan(3);
    m.stop();
  }, 120_000);
});

describe.skipIf(!OLD)("the user memory", () => {
  const syx = () => {
    const ms = demoDump(), out = new Uint8Array(ms.reduce((n, x) => n + x.length, 0));
    ms.reduce((at, x) => (out.set(x, at), at + x.length), 0);
    return out;
  };
  it("SEND OUT MIDI: nothing is sent while the page listens, and the dump is the unit's", async () => {
    const a = cable(), p = await oldPage(a, new MemoryStores());
    await p.click("Check unit");
    await p.says("SR-18 on V2.07");
    await p.tab("Backup & restore");
    await p.click("Save your patterns & songs");
    await p.says("Listening");
    await pass(1500);
    a.mark();
    a.sim.sendOutMidi(demoDump());
    await p.says(/packets/);
    await pass(200);
    expect(flow(a)).toEqual([]);
    const b = cable(), { m, place } = await newPage(b, new MemoryStores()), got = capture(place.unit, never());
    await pass(1500);
    b.mark();
    b.sim.sendOutMidi(demoDump());
    const d = await finished(got);
    expect(d?.complete).toBe(true);
    expect(b.sent).toEqual([]);
    expect(d?.messages.length).toBe(demoDump().length);
    m.stop();
  }, 60_000);

  it("the restore, also with an answer lost or late, and then again", async () => {
    for (const faults of [{}, { 150: "lost" }, { 40: "late" }] as Record<number, Fault>[]) {
      const say = `restore ${JSON.stringify(faults)}`;
      const a = cable(), p = await oldPage(a, new MemoryStores());
      await p.click("Check unit");
      await p.says("SR-18 on V2.07");
      await p.tab("Backup & restore");
      await p.file("User-memory backup file", "mine.syx", syx());
      await p.tick("Replace ALL user memory on the unit with it");
      await p.tick("Every other MIDI source is unplugged from the SR-18, and the unit is stopped");
      a.mark(faults);
      await p.click("Write it to the SR-18");
      await p.says(/Written and read back|Run it again/);
      const b = cable(), { m, place } = await newPage(b, new MemoryStores()), dump = checkUserBackup("mine.syx", syx());
      if ("refused" in dump) throw new Error(dump.refused);
      b.mark(faults);
      const end = await finished(restoreUser(place, dump, nothing));
      expect(end.end, say).toBe(Object.keys(faults).length ? "failed" : "done");
      same(a, b, say);
      expect(alike(b.sim.sf, a.sim.sf), say).toBe(true);
      b.mark();
      expect(await finished(restoreUser(place, dump, nothing)), say).toEqual({ end: "done" });
      m.stop();
      endOld?.();
    }
  }, 120_000);
});

describe.skipIf(!OLD)("Download Ready", () => {
  it("one sector rebuilt from the backup and sent", async () => {
    const a = cable(), as = await backedUp(), p = await oldPage(a, as);
    await p.click("Check unit");
    await p.says("SR-18 on V2.07");
    await p.tab("Firmware");
    await p.says("Each bank of the ROM backup holds 8 sectors");
    await p.click("Build");
    await p.says("built and checked");
    await p.click("Send");
    await p.says("Hold REC and switch it on");
    a.sim.powerCycle("REC");
    await pass(3000);
    a.mark();
    await p.mark("The SR-18's screen says Download Ready");
    await p.click("It says Download Ready: send");
    await p.says("✓ Sent sector");
    await pass(3000);

    const b = cable(), bs = await backedUp(), { m, place } = await newPage(b, bs);
    const made = await finished(rebuild(place, 0x480000));
    expect(m.recovery.begin(place, made)).toBe(true);
    b.sim.powerCycle("REC");
    await pass(3000);
    b.mark();
    await finished(m.recovery.send(made, null));
    expect(m.recovery.job.state).toEqual({ is: "done" });
    await pass(3000);
    // not one message beside the blocks, for as long as the page keeps the unit
    expect(b.sent.map((s) => s.hex)).toEqual(a.sent.map((s) => s.hex));
    for (let i = 1; i < a.sent.length; i++) if (b.sent[i]!.t - b.sent[i - 1]!.t < a.sent[i]!.t - a.sent[i - 1]!.t) throw new Error(`block ${i} comes sooner than from the old page`);
    expect(alike(b.sim.nor.read(0x480000, 0x20000), a.sim.nor.read(0x480000, 0x20000))).toBe(true);
    // switched off and on: then it is asked again
    b.sim.powerCycle();
    b.mark();
    m.recovery.end();
    await until(() => m.linked, "the unit back");
    expect(b.sent[0]!.hex).toBe("f000000e2d0800f7");
    m.stop();
  }, 60_000);

  it.skipIf(!UPDATE)("V2.07 from Alesis' own file, the check that it landed; then the sound ROM's check and stock 1.02", async () => {
    const file = updateFile();
    const a = cable(), as = await backedUp(), p = await oldPage(a, as);
    await p.click("Check unit");
    await p.says("SR-18 on V2.07");
    await p.tab("Firmware");
    await p.file(null, "ld32-app-1.02.syx", file);
    await p.says("4 edits applied");
    await p.click("Skip: nothing to keep");
    await p.mark("I've read what can go wrong");
    await p.click("Send V2.07 to the unit");
    const load = async (what: string) => {
      await p.says("Hold REC and switch it on");
      a.sim.powerCycle("REC");
      await pass(3000);
      a.mark();
      await p.mark("The SR-18's screen says Download Ready");
      await p.click(`It says Download Ready: send ${what}`);
      await p.says(`Sent ${what}`);
      await pass(3000);
      return { sent: [...a.sent] };
    };
    const wasOn = await load("V2.07");
    a.sim.powerCycle();
    a.mark();
    await p.click("Check the update took");
    await p.says("Every byte of V2.07 is on the unit");
    const wasLanded = snapshot(a);

    const b = cable(), bs = await backedUp(), { m, place } = await newPage(b, bs), f = m.install;
    f.begin("on", false);
    f.next();
    f.walk.tick("risk", true);
    f.next();
    f.walk.tick("own", true);
    f.next();
    await finished(f.choose(new Blob([file as BlobPart])));
    expect(f.said?.bad, f.said?.text).toBe(false);
    const gaps = (x: { sent: { t: number; hex: string }[] }, y: { sent: { t: number; hex: string }[] }) => {
      expect(y.sent.map((s) => s.hex)).toEqual(x.sent.map((s) => s.hex));
      for (let i = 1; i < x.sent.length; i++) if (y.sent[i]!.t - y.sent[i - 1]!.t < x.sent[i]!.t - x.sent[i - 1]!.t) throw new Error(`message ${i} comes sooner than from the old page`);
    };
    const send = async () => {
      while (f.walk.at !== "find") (f.next(), await breath());
      b.sim.powerCycle("REC");
      await pass(3000);
      b.mark();
      await finished(f.find());
      expect(f.found, f.said?.text).toBe(true);
      f.next();
      await finished(f.send());
      expect(f.job.state, "sent").toEqual({ is: "done" });
      await pass(3000);
      return { sent: [...b.sent] };
    };
    gaps(wasOn, await send());
    b.sim.powerCycle();
    b.mark();
    f.next(); // to the step that looks whether it took: only then may the page speak to the unit
    f.ask();
    m.expect();
    await until(() => m.linked, "V2.07 answers");
    b.mark();
    expect(await finished(landed(place.unit, f.images!.on.bytes))).toMatchObject({ is: "whole" });
    // both ask for the product too, the old page after its ping, the new one before its first job
    const landing = (c: Cable) => ({ sent: c.sent.filter((x) => !x.hex.startsWith("f000000e2d080164570b02")) }) as Cable;
    same(landing(wasLanded), landing(b), "the check of the app", true);
    expect(flow(b).length).toBeGreaterThan(25);

    // ---- back to stock
    (p.root.querySelectorAll("input[name=fw-goal]")[1] as HTMLInputElement).click();
    await pass(100);
    await p.click("Skip: nothing to keep");
    await p.mark("I've read what can go wrong");
    a.mark();
    await p.click("Check the sound ROM");
    await p.says(/most|differ/);
    await until(() => idle(a), "the old check's end");
    const checked = flow(a);
    b.mark();
    const first = await finished(checkStock(place, { progress: nothing }));
    expect(first).toMatchObject({ is: "checked", rep: { unknown: true } });
    expect(flow(b)).toEqual(checked.slice(0, flow(b).length));
    expect(stockGate(place, first, true, "STOCK")).toBeNull(); // this unit's own backup is here: compare with that
    const own = await finished(checkStock(place, { own: true, progress: nothing }));
    expect(stockGate(place, own, true, "")).toBe("factory");
    m.stockOk = true;
    f.begin("off", false);
    f.next();
    f.walk.tick("risk", true);
    f.next();
    f.walk.tick("own", true);
    f.next();
    if (!f.images) await finished(f.choose(new Blob([file as BlobPart])));
    const off = await send();
    expect(off.sent.length).toBe(1707);
    b.sim.powerCycle();
    expect(b.sim.os).toBe("1.02");
    m.stop();
  }, 240_000);
});
