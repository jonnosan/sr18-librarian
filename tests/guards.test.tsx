// @vitest-environment happy-dom
/** What two independent reviews found (28 Dec 2026): the only backup touched while a job rests on it, an answer taken for a whole firmware, and things of
 *  one unit, the demo unit's above all, still chosen for another. By hand on the whole page. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dumpSyx } from "../src/core/capture";
import { DEMO_LABEL, demoDump, demoRom } from "../src/demo";
import { wavBytes } from "../src/formats/wav";
import { landedNote } from "../src/install";
import { backUp, importBackup, removeAll, removeBackup, removeDump, writeSums } from "../src/jobs/backup";
import { markSoundsChanged } from "../src/jobs/marks";
import { demoStockImage, demoV207Image } from "../src/loader/firmware";
import { BANK_BYTES, type DumpStore, MemoryStore, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { safetyCopy, sumsText } from "../src/rom/sums";
import { type PickedFile, dumpTar, importDump, importLeft, settleImport } from "../src/rom/transfer";
import { finished, pass, until } from "./cable";
import { cable, files } from "./pages";
import { type Hand, OURS, backedUp, begin, finish, open } from "./drive";

// the page's own made-up firmware may go to the simulated unit here; that it can't otherwise is loader.test.ts's and install-page.test.ts's
vi.mock("../src/loader/firmware", async (real) => {
  const m = await real<typeof import("../src/loader/firmware")>();
  return { ...m, refuseToSend: (b: Uint8Array) => m.refuseToSend(b, true) };
});
vi.setConfig({ testTimeout: 120_000 });
beforeEach(begin);
afterEach(finish);
const MINE = "My SR-18";
const remembered = () => localStorage.setItem("sr18-ports", JSON.stringify({ input: "Interface", output: "Interface" }));
const off = (p: Hand, sel: string) => p.$<HTMLButtonElement>(sel)?.disabled;
const unfold = (p: Hand) => { p.$<HTMLDetailsElement>("#backup-files")!.open = true; p.$("#backup-files")!.dispatchEvent(new Event("toggle")); };
const ours = () => { const c = cable(); c.sim.writeNor(0, OURS); c.sim.powerCycle(); return c; };
const real = async (p: Hand) => { await p.tab("start"); await p.click("#mine"); await until(() => p.m.mode === "unit" && !!p.m.face, "the real unit"); };
const answer = (yes: boolean) => document.querySelector<HTMLElement>(yes ? "#answer-yes" : "#answer-no")!.click();
const picked = async (s: DumpStore): Promise<PickedFile[]> => Promise.all((await s.list()).map(async (name) => { const data = await s.read(name); return { name, bytes: async () => data }; }));
const OTHER = (() => { const r = Uint8Array.from(OURS); for (let b = 0; b < 32; b++) if (b * BANK_BYTES + 0x90000 < r.length) r[b * BANK_BYTES + 0x90000] = 0x77; return r; })();

describe("the backup, while something rests on it", () => {
  /** Every way to touch it, on the page and below. */
  async function untouched(p: Hand, label: string, what: string) {
    const store = p.m.stores.open(label), was = (await store.list()).filter((n) => n.endsWith(".bin")).length, tar = await picked(store);
    expect(p.m.holds, what).toBeTruthy();
    for (const change of [() => removeBackup(p.m), () => removeAll(p.m), () => removeDump(p.m, "x"), () => writeSums(p.m)]) await expect(change(), what).rejects.toThrow(p.m.holds!);
    expect(await importBackup(p.m, tar), what).toMatchObject({ ok: false, why: expect.stringContaining("Wait until that has ended") });
    void p.t.backup.remove();
    await pass(50);
    expect(p.t.backup.said, what).toEqual({ bad: true, text: expect.stringMatching(/^Not deleted: .* Wait until that has ended/) });
    expect((await store.list()).filter((n) => n.endsWith(".bin")).length, what).toBe(was);
    expect(p.t.files.ok || what === "the backup", what).toBe(true); // nothing was touched, and it is said so still
    await p.tab("backup");
    if (!p.$("#backup-files")) return; // the backup itself runs
    unfold(p);
    await pass(30);
    for (const id of ["#backup-remove", "#import-folder", "#import-tar"]) expect(off(p, id), `${what} ${id}`).toBe(true);
    expect(p.text("#files-wait"), what).toContain(p.m.holds!);
  }
  it("any job of a demo unit", async () => {
    const p = open({ stores: await backedUp() });
    await p.demo(); await until(() => p.t.files.ok);
    let end: () => void = () => undefined;
    const job = p.m.unit!.job("a Drum Set is being written", () => new Promise<void>((r) => (end = r)));
    await until(() => !!p.m.holds);
    await untouched(p, DEMO_LABEL, "the demo unit");
    end(); await finished(job);
    await pass(100);
    expect([off(p, "#backup-remove"), p.$("#files-wait")]).toEqual([false, null]);
  });
  it("a Drum Set's write, a put-back, the user memory, a backup, on a real unit", async () => {
    const label = MINE, c = ours(), stores = await backedUp(OURS, label), p = open({ stores, cable: c }), { sim } = c;
    await p.mine();
    await p.tab("drumsets");
    await p.files("#add-wavs", ["a.wav", wavBytes(new Uint8Array(6000).map((_, i) => (i * 13) & 0xff), 22050, 1, 16)]);
    await p.click("#skip-mine"); await p.click("#look"); await p.says("#ready", "✓"); await p.click("#alone"); await p.type("#erase-word", "ERASE");
    await p.click("#write");
    await until(() => p.t.drumsets.step?.step === "sectors", "the sectors");
    await untouched(p, label, "a Drum Set");
    await until(() => p.t.drumsets.end !== null, "its end");
    expect(p.t.drumsets.end!.end).toBe("done");
    await p.click("#factory-compare");
    await p.click("#factory-alone"); await p.click("#factory-back");
    await until(() => p.t.factory.step?.step === "sectors", "the put-back");
    await untouched(p, label, "the put-back");
    await until(() => p.t.factory.end !== null, "its end");
    expect(p.t.factory.end!.end).toBe("done");
    await p.files("#mine-file", ["mine.syx", dumpSyx({ messages: demoDump() } as never)]);
    await p.click("#mine-replace"); await p.click("#mine-alone"); await p.click("#mine-write");
    await until(() => !!p.t.restore.writing, "the user memory");
    await untouched(p, label, "the user memory");
    await until(() => !!p.t.restore.end, "its end");
    expect(p.t.restore.end!.end).toBe("done");
    for (let b = 5; b < 32; b++) await stores.open(label).remove(binName(b));
    await stores.open(label).remove(SUMS);
    void p.t.backup.start();
    await until(() => !!p.t.backup.progress, "the backup");
    await untouched(p, label, "the backup");
    p.t.backup.pause();
    await until(() => !p.t.backup.running);
    expect(sim.violations).toEqual([]);
  });
  it("asked before a write began, and answered while it runs: refused; and one that was asked for another unit's name", async () => {
    const c = ours(), p = open({ stores: await backedUp(OURS, MINE), cable: c });
    await p.mine(); await p.tab("backup"); unfold(p);
    await p.click("#backup-remove");
    let end: () => void = () => undefined;
    const job = p.m.unit!.job("a Drum Set is being written", () => new Promise<void>((r) => (end = r)));
    await pass(50);
    answer(true);
    await p.says("#backup-said", "Not deleted: a Drum Set is being written");
    end(); await finished(job);
    await p.click("#backup-remove");
    p.m.setLabel("Another");
    answer(true);
    await p.says("#backup-said", "another name, was chosen meanwhile");
    expect((await p.m.stores.open(MINE).list()).length).toBe(33);
  });
  it("and no job begins, and no other unit is connected, while the files are being changed", async () => {
    const p = open({ stores: await backedUp(OURS, MINE), cable: ours() });
    await p.mine();
    const free = p.m.keepFiles("a backup is being brought in");
    await expect(finished(p.m.unit!.job("x", async () => 1))).rejects.toThrow("a backup is being brought in");
    expect(await finished(backUp(p.m.place!, { stop: new AbortController().signal, progress: () => undefined }))).toMatchObject({ end: "stopped", why: expect.stringContaining("brought in") });
    expect(p.m.startDemo()).toBe(false);
    free();
    expect(await finished(p.m.unit!.job("x", async () => 1))).toBe(1);
  });
  it("deleting it leaves the saved patterns, the Drum Sets and a write's notes; each can go by itself, and all of it together", async () => {
    const stores = await backedUp(OURS, MINE), s = stores.open(MINE), syx = dumpSyx({ messages: demoDump() } as never), D = "sr18-user-memory-20261220-1010.syx";
    await s.put(D, syx); await s.put("sr18-user-memory-20261221-1010.syx", syx); await s.put("bank-build-aa.tar", new Uint8Array(1024)); await s.put("install-journal.json", new TextEncoder().encode("{}"));
    const p = open({ stores });
    await p.tab("backup"); await p.has("#backup-whole"); unfold(p);
    await p.click("#backup-remove");
    expect(document.querySelector("#question")!.textContent).toContain("Only the ROM backup goes");
    answer(true);
    await until(() => !p.t.files.status?.bytes && !!p.t.files.safety, "it is gone");
    expect(await s.list()).toEqual(["bank-build-aa.tar", "install-journal.json", D, "sr18-user-memory-20261221-1010.syx"]);
    await p.click(`button[aria-label='Delete ${D}']`);
    answer(true);
    await until(() => p.t.files.dumps.length === 1, "one is left");
    await p.click("#remove-all");
    const q = document.querySelector("#question")!.textContent!;
    for (const x of ["20261221", "1 Drum Set that was written", "notes of how far"]) expect(q).toContain(x);
    answer(true);
    await until(() => !p.t.files.labels.length, "all of it");
    expect(await stores.labels()).toEqual([]);
  });
});

describe("a backup that is brought in", () => {
  /** A store with no room for more than `left` files. */
  const full = (s: MemoryStore, left: number) => { const put = s.put.bind(s); s.put = async (n, d) => { if (left-- <= 0) throw new Error("Failed to execute 'write': No space available for this operation"); return put(n, d); }; return () => (s.put = put); };
  it("no room at bank 12: said, the backup that was here is as it was, and the page says of it what is so", async () => {
    const stores = await backedUp(OURS, MINE), s = stores.open(MINE), was = new Map(s.files), from = await backedUp(OTHER, "x"), p = open({ stores });
    const tar = new Uint8Array(await new Blob((await dumpTar(from.open("x"))) as BlobPart[]).arrayBuffer());
    await p.tab("backup"); await p.says("#backup-whole", "Whole and checked"); unfold(p);
    full(s, 13);
    await p.files("#import-tar", ["b.tar", tar]);
    await p.says("#backup-said", "Not imported: This browser has no room left");
    expect(p.text("#backup-said")).toContain("The backup that was here is as it was");
    expect([...s.files.keys()].sort()).toEqual([...was.keys()].sort());
    for (const [n, d] of was) expect(s.files.get(n) === d, n).toBe(true);
    await p.says("#backup-whole", "Whole and checked");
  });
  it("whatever goes wrong below: the page looks at the files again, and doesn't say what was so before", async () => {
    const stores = await backedUp(OURS, MINE), s = stores.open(MINE), from = await backedUp(OTHER, "x"), p = open({ stores });
    await p.tab("backup"); await p.says("#backup-whole", "Whole and checked");
    const rename = s.rename.bind(s);
    let n = 0;
    s.rename = async (a, b) => { if (++n > 2) throw new Error("the disk is gone"); return rename(a, b); };
    void p.t.backup.takeFolder(() => picked(from.open("x")));
    await p.says("#backup-said", "the disk is gone");
    expect(p.text("#backup-said")).toContain("isn't all in its place yet");
    await until(() => p.t.files.safety !== null, "looked at again");
    expect(p.t.files.ok).toBe(false);
    expect(p.text("#rom-backup")).not.toContain("Whole and checked");
    s.rename = rename; // the page loaded again
    p.end();
    const q = open({ stores });
    await q.tab("backup");
    await q.says("#backup-whole", "Whole and checked");
    expect(await importLeft(s)).toBe(false);
    expect((await s.read(binName(0), 0x90000, 1))[0]).toBe(0x77);
  });
  it("cut off at any moment: the old one whole or the new one, never a mix that passes", async () => {
    const a = (await backedUp(OURS, "a")).open("a"), b = (await backedUp(OTHER, "b")).open("b"), from = await picked(b), ends = new Set<string>();
    const sums = [await sumsText(a), await sumsText(b)];
    for (let cut = 0; cut < 105; cut++) {
      const s = MemoryStore.from("s", a.files);
      let left = cut;
      const cutting = new Proxy(s, { get: (t, k) => { const f = Reflect.get(t, k); return typeof f !== "function" ? f : ["put", "rename", "remove"].includes(String(k)) ? async (...x: unknown[]) => { if (left-- <= 0) throw new Error("cut"); return f.apply(t, x); } : f.bind(t); } });
      const whole = await importDump(from, cutting).then((r) => r.ok, () => false);
      const safe = await safetyCopy(s);
      if (safe.ok) expect(sums, `${cut}`).toContain(new TextDecoder().decode(await s.read(SUMS)));
      await settleImport(s);
      expect((await safetyCopy(s)).ok, `cut ${cut}`).toBe(true);
      expect((await s.list()).length, `cut ${cut}`).toBe(33);
      const is = sums.indexOf(new TextDecoder().decode(await s.read(SUMS)));
      expect(is, `cut ${cut}`).toBeGreaterThanOrEqual(0);
      ends.add(`${whole ? "done" : "cut"} ${is}`);
    }
    expect([...ends].sort()).toEqual(["cut 0", "cut 1", "done 1"]);
  });
  it.each(["move", "copy"] as const)("the same where a browser puts a file in place in steps, by %s: cut between any two, a whole backup is left", async (how) => {
    const a = (await backedUp(OURS, "a")).open("a"), b = (await backedUp(OTHER, "b")).open("b"), from = await picked(b), sums = [await sumsText(a), await sumsText(b)], ends = new Set<number>();
    for (let cut = 0; cut < 175; cut++) {
      const s = MemoryStore.from("s", a.files);
      let left = cut;
      const step = async (f: () => Promise<unknown>) => { if (left-- <= 0) throw new Error("cut"); await f(); };
      const slow = new Proxy(s, { get: (t, k) => {
        if (k === "rename") return async (x: string, y: string) => {
          if (how === "move") return await step(async () => { if ((await t.size(y)) !== null) await t.remove(y); }), step(() => t.rename(x, y));
          const d = await t.read(x);
          await step(() => t.put(y, new Uint8Array(0))); await step(() => t.put(y, d.slice(0, d.length >> 1))); await step(() => t.put(y, d)); await step(() => t.remove(x));
        };
        const f = Reflect.get(t, k);
        return typeof f !== "function" ? f : k === "put" || k === "remove" ? async (...x: unknown[]) => { await step(() => f.apply(t, x)); } : f.bind(t);
      } });
      await importDump(from, slow).catch(() => undefined);
      await settleImport(s);
      expect((await safetyCopy(s)).ok, `${how}, cut ${cut}`).toBe(true);
      expect((await s.list()).length, `${how}, cut ${cut}`).toBe(33);
      ends.add(sums.indexOf(new TextDecoder().decode(await s.read(SUMS))));
    }
    expect([...ends].sort()).toEqual([0, 1]);
  }, 120_000);
  it("what the page before this one put here since stays, and what it left half-way is not gone on with", async () => {
    const b = (await backedUp(OTHER, "b")).open("b"), s = MemoryStore.from("s", (await backedUp(OURS, "a")).open("a").files);
    await s.put("import-whole.txt", await b.read(SUMS));
    await s.put(`import-${binName(3)}`, await b.read(binName(3)));
    await settleImport(s);
    expect((await safetyCopy(s)).ok).toBe(true);
    expect((await s.list()).length).toBe(33);
    // version 1's import, cut off: the sums and the first banks of another unit
    const stores = new MemoryStores(), half = stores.open(DEMO_LABEL);
    for (const n of [SUMS, ...Array.from({ length: 12 }, (_, i) => binName(i))]) await half.put(n, await b.read(n));
    const p = open({ stores });
    await p.demo(); await p.tab("backup");
    await p.says("#backup-torn", "a part of a backup that was brought in");
    expect(p.$("#backup-start")).toBeNull();
    expect(await finished(backUp(p.m.place!, { stop: new AbortController().signal, progress: () => undefined }))).toMatchObject({ end: "stopped", why: expect.stringContaining("doesn't go on with it") });
    expect((await half.list()).length).toBe(13);
    unfold(p);
    await p.click("#backup-remove");
    answer(true);
    await p.has("#backup-start");
  });
  it("another tab is only connected: why it isn't deleted is so", async () => {
    const stores = await backedUp(OURS, MINE), a = open({ stores, cable: ours() });
    await a.mine();
    const b = open({ stores });
    await b.tab("backup"); await b.has("#backup-whole");
    void b.t.backup.remove();
    await b.says("#backup-said", "another tab of this page is using the unit or its backup. Disconnect there, or close that tab.");
    expect(b.text("#backup-said")).not.toContain("a backup is running");
  });
});

describe("the computer kept awake", () => {
  it.each([true, false])("said only while it is so (%s)", async (lets) => {
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: async () => { if (!lets) throw new Error("no"); return { released: false, release: async () => undefined }; } } });
    try {
      const p = open();
      await p.demo(); await p.tab("backup"); await p.click("#backup-start");
      await until(() => !!p.t.backup.progress && p.t.backup.awake === lets, "it runs");
      await pass(200);
      expect(p.text("#rom-backup")).toContain("Keep this tab in front.");
      expect(p.text("#rom-backup").includes("the page keeps the computer awake")).toBe(lets);
      expect(!!p.$("#may-sleep")).toBe(!lets);
      p.t.backup.pause();
      await until(() => !p.t.backup.running);
    } finally {
      delete (navigator as { wakeLock?: unknown }).wakeLock;
    }
  });
});

describe("after an install", () => {
  /** Through the steps on a "real" unit to the last one. `early`: switched off so long before the step "Update mode" that its last reading went unanswered. */
  async function sent(way: "on" | "off", early: number, o: { takes?: boolean; torn?: boolean } = {}) {
    const c = cable(), p = open({ cable: c }), f = p.m.install;
    remembered();
    markSoundsChanged({ label: MINE }, false);
    await real(p); await pass(1000); await p.tab("firmware");
    f.begin(way, false); f.next(); f.walk.tick("risk", true); f.next(); f.walk.tick("own", true); f.next();
    f.images = await finished(f.route.pretendImages());
    if (early) { c.sim.powerCycle("REC"); await pass(early); }
    p.m.stockOk = true;
    f.next(); if (way === "off") f.next();
    if (!early) { await pass(3000); c.sim.powerCycle("REC"); }
    if (o.torn) c.sim.misjudgeErase.add(0x40000);
    if (o.takes === false) c.sim.powerCycle();
    await pass(2000);
    await p.click("#fw-find"); await until(() => f.found); f.next(); await p.click("#send"); await until(() => f.job.state.is === "done"); f.next(); await pass(20_000);
    c.sim.powerCycle(); await pass(3000);
    return { c, p };
  }
  it.each([0, 5000])("bytes that didn't land are found, also when the unit was off %d ms early", async (early) => {
    const { p } = await sent("on", early, { torn: true });
    await p.click("#fw-connect");
    await pass(100);
    expect(p.t.took.is).not.toBe("none");
    await p.says("#landed", "did not land");
    expect(landedNote()).toBe("torn");
  });
  it.each([0, 5000])("Alesis' own back: silence counts only after the minute (off %d ms early)", async (early) => {
    const { p, c } = await sent("off", early);
    await p.click("#fw-silent");
    await pass(50_000);
    expect([p.t.took.is, p.$("#fw-answer")]).toEqual(["asking", null]);
    await pass(30_000);
    expect(p.text("#fw-answer")).toContain("Nothing answered");
    expect(c.sim.nor.read(0x20000, 0x1000)).toEqual(demoStockImage().slice(0, 0x1000));
    expect(landedNote()).toBeNull();
  });
  it("a unit that never took it: it answers, and nothing says that all is well", async () => {
    const { p, c } = await sent("off", 5000, { takes: false });
    await p.click("#fw-silent");
    await p.says("#fw-answer", "still answers as V2.07");
    await pass(70_000);
    expect(p.text("#step-check")).not.toContain("Nothing answered");
    expect(c.sim.nor.read(0x20000, 0x1000)).toEqual(demoV207Image().slice(0, 0x1000));
    p.end();
    const q = open({ cable: c });
    await real(q); await pass(2000); await q.tab("sounds");
    expect(q.text("#unchecked")).toContain("it didn't take 1.02");
  });
  it("V2.07 answers and nobody has looked: the last step says so, and offers it", async () => {
    const { p } = await sent("on", 0);
    p.m.install.ask();
    p.m.expect();
    await until(() => p.m.linked, "it answers");
    await p.has("#not-looked");
    expect(p.text("#not-looked")).toContain("Nobody has looked yet");
    await p.click("#look-now");
    await p.says("#landed", "Every byte of V2.07");
    expect([p.$("#not-looked"), landedNote()]).toEqual([null, null]);
  });
  it("found torn: still said after the page was loaded again, and again; until its owner or a look says otherwise", async () => {
    const { p, c } = await sent("on", 0, { torn: true });
    await p.click("#fw-connect");
    await p.says("#landed", "did not land");
    p.end();
    for (let i = 0; i < 3; i++) {
      const q = open({ cable: c });
      await real(q); await pass(3000); await q.tab("drumsets");
      expect(q.text("#unchecked"), `load ${i + 1}`).toContain("some of its bytes were missing");
      await q.tab("firmware");
      expect(q.text("#look-note")).toContain("Send all of V2.07 again");
      if (i === 2) {
        const f = q.m.install;
        f.images = await finished(f.route.pretendImages()); f.tell();
        c.sim.misjudgeErase.clear();
        c.sim.writeNor(0x20000, demoV207Image());
        await q.click("#landed-check");
        await q.says("#landed", "Every byte");
      }
      q.end();
    }
    expect(landedNote()).toBeNull();
  });
  it("sent to the end, and the page loaded again before anybody asked", async () => {
    const { p, c } = await sent("on", 0);
    p.end();
    for (let i = 0; i < 2; i++) {
      const q = open({ cable: c });
      await real(q); await pass(3000); await q.tab("sounds");
      expect(q.text("#unchecked")).toContain("nobody has looked yet");
      expect(q.$("#unasked")).toBeNull();
      if (i) await q.click("#unchecked-ok"), expect(q.$("#unchecked")).toBeNull();
      q.end();
    }
    expect(landedNote()).toBeNull();
  });
});

describe("one unit's things, and another unit", () => {
  const both = async () => { const stores = await backedUp(OURS, MINE), d = await backedUp(demoRom(), DEMO_LABEL); stores.stores.set(DEMO_LABEL, d.open(DEMO_LABEL)); return stores; };
  it("a Recovery that broke off on a real unit, and one practised on the demo unit: the real one is still left alone", async () => {
    const c = ours(), p = open({ stores: await both(), cable: c }), r = p.m.recovery;
    remembered();
    await real(p); await until(() => p.t.files.ok);
    await p.tab("firmware"); await p.click("#sector-build"); await p.click("#sector-begin");
    c.sim.powerCycle("REC");
    await p.click("#send"); await until(() => r.job.state.is === "running" && r.job.state.confirmed > 100, "under way");
    r.job.stop(true); await until(() => !r.job.running); await pass(100);
    expect([r.needsOff, r.mustGo]).toEqual([true, true]);
    await p.click("#sector-end");
    c.mark();
    await p.tab("start"); await p.click("#demo"); await until(() => p.m.mode === "demo" && p.t.files.ok);
    await p.tab("firmware"); await p.click("#sector-build"); await p.click("#sector-begin"); await pass(100);
    expect([r.needsOff, r.mustGo, p.$("#sector-off")]).toEqual([true, false, null]);
    await p.click("#sector-demo-rec"); await p.click("#send"); await p.says("#send-state", "was sent"); // and it can be practised
    expect(r.needsOff).toBe(true);
    await p.click("#sector-end"); await pass(500);
    await p.tab("start"); await p.click("#mine"); await pass(8000);
    expect([r.needsOff, c.sent.length, !!p.$("#recovery-broke")]).toEqual([true, 0, true]);
    c.sim.powerCycle();
    await p.click("#recovery-was-off");
    await until(() => p.m.linked, "asked again");
    expect(r.needsOff).toBe(false);
    // and another tab's break after that word counts again
    localStorage.setItem("sr18-recovery:begun", "yes");
    expect(r.needsOff).toBe(true);
  });
  it("a sector made on the demo unit while a real one is being connected isn't kept, and isn't sent whatever happens", async () => {
    const c = cable(), stores = await both(), p = open({ stores, cable: c });
    remembered();
    await p.demo(); await until(() => p.t.files.ok);
    const s = stores.open(DEMO_LABEL), read = s.read.bind(s);
    s.read = async (...a: Parameters<typeof read>) => { await new Promise((r) => setTimeout(r, 40)); return read(...a); };
    await p.tab("firmware"); await p.click("#sector-build");
    const making = p.t.sector.busy;
    await real(p); await until(() => !p.t.sector.busy, "made"); await pass(100);
    expect([making, p.t.sector.built]).toEqual([true, null]);
    await p.tab("firmware");
    expect(p.text("#sector-said")).toContain("Not kept");
    // below the page: one that was made for another unit
    const { rebuild } = await import("../src/recovery");
    const wrong = await finished(rebuild({ unit: null as never, demo: true, stores, label: DEMO_LABEL }, 0x480000)), right = await finished(rebuild(p.m.place!, 0x480000)), r = p.m.recovery;
    expect([r.begin(p.m.place!, wrong), r.said]).toEqual([false, expect.stringContaining("another unit")]);
    expect(r.begin(p.m.place!, right)).toBe(true);
    c.sim.powerCycle("REC"); await pass(1000); c.mark();
    await finished(r.send(wrong, null));
    expect([c.sent.length, r.said]).toEqual([0, expect.stringContaining("another unit")]);
    await stores.open(MINE).write(binName(9), 5, Uint8Array.of(1)); // the backup is another one by now
    await finished(r.send(right, null));
    expect([c.sent.length, r.said]).toEqual([0, expect.stringContaining("Nothing was sent")]);
    r.end();
  });
  it("a sector whose backup was deleted isn't offered any more; nor under another name", async () => {
    const p = open({ stores: await backedUp(OURS, MINE), cable: ours() });
    await p.mine(); await until(() => p.t.files.ok);
    await p.tab("firmware"); await p.click("#sector-build"); await p.has("#sector-built");
    void p.t.backup.remove(); await pass(1000);
    expect((await p.m.stores.open(MINE).list()).length).toBe(0);
    expect([p.$("#sector-built"), p.$("#sector-begin")]).toEqual([null, null]);
  });
  it("patterns saved from the demo unit aren't chosen for a real one; a file that its owner chose stays", async () => {
    const c = cable(), p = open({ cable: c });
    remembered();
    await p.demo(); await p.tab("backup"); await p.click("#save-mine"); await p.click("#demo-dump"); await p.click("#mine-captured"); await p.has("#mine-checked");
    await real(p); await p.tab("backup");
    expect([p.$("#mine-checked"), p.t.restore.source, p.t.restore.checked]).toEqual([null, null, null]);
    expect(p.text("#captured-of")).toContain(`It is from “${DEMO_LABEL}”, not from “${MINE}”`);
    c.sim.sf.fill(0x55);
    p.t.restore.set({ replace: true, alone: true });
    void p.t.restore.write(); await pass(3000);
    expect(c.sim.sf.every((x) => x === 0x55)).toBe(true);
    await p.files("#mine-file", ["mine.syx", dumpSyx({ messages: demoDump() } as never)]);
    await p.has("#mine-checked");
    p.m.setLabel("Another");
    await pass(100);
    expect(p.text("#mine-checked")).toContain("mine.syx");
    expect(files(p.m.stores, "x").holds).toBeNull();
  });
});

it("the old addresses inside Help lead to their place", async () => {
  for (const id of ["help-demo", "help-nothing-firmware"]) {
    const seen: string[] = [];
    (Element.prototype as unknown as { scrollIntoView(this: Element): void }).scrollIntoView = function () { seen.push(this.id); };
    const p = open({ at: `/#${id}` });
    await pass(50);
    expect(seen).toContain(id);
    p.end();
  }
});
