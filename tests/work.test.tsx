// @vitest-environment happy-dom
/** The long jobs by hand on the page: a Drum Set made, stopped, gone on with; the backup's files; patterns and factory sounds written back; V2.07 on and
 *  off; a sector rebuilt. The bytes are held to version 1 in tests/golden; here it is the page's own gates, words and state. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dumpSyx } from "../src/core/capture";
import { demoDump, demoRom } from "../src/demo";
import { wavBytes } from "../src/formats/wav";
import { putBackWord } from "../src/jobs/soundrom";
import { MemoryStores } from "../src/rom/dumpstore";
import { dumpTar } from "../src/rom/transfer";
import { safetyCopy } from "../src/rom/sums";
import { KEYS } from "../src/write/stub";
import { pass, until } from "./cable";
import { cable } from "./pages";
import { OURS, type Hand, backedUp, begin, finish, open } from "./drive";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(begin);
afterEach(finish);
type Given = [string, Uint8Array];
const wav = (name: string, frames: number, rate = 22050, ch = 1, bits = 16, seed = 0): Given => {
  const pcm = new Uint8Array((bits / 8) * ch * frames);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 13 + frames + seed) & 0xff;
  return [name, wavBytes(pcm, rate, ch, bits)];
};
const THREE = [wav("a_kick.wav", 3000), wav("b_hat.wav", 1200, 22050, 1, 16, 3), wav("c_vox.wav", 4000, 44100)];
const enabled = (p: Hand, sel: string) => !!p.$(sel) && !p.$<HTMLButtonElement>(sel)!.disabled;
const MIB = 0x20000;
const factory = (at: number) => { const out = new Uint8Array(MIB).fill(0xff); out.set(demoRom().subarray(at, at + MIB)); return out; };
const sayUpTo = async (p: Hand) => { await p.click("#look"); await p.says("#ready", "✓ V2.07, stopped"); await p.click("#alone"); await p.type("#erase-word", "ERASE"); };

async function drumSets(stores: MemoryStores, files = THREE) {
  const p = open({ stores });
  await p.demo();
  await p.tab("drumsets");
  if (files.length) await p.files("#add-wavs", ...files);
  return p;
}

describe("a Drum Set", () => {
  it("files, plan, the gate, the write; then the unit plays them, and the saved patterns can go back", async () => {
    const stores = await backedUp(), p = await drumSets(stores), { sim } = p.m.demoNow!;
    await p.says("#plan-sum", "3 samples");
    expect(p.text("#plan")).toContain("c_vox.wav");
    expect(p.root.querySelectorAll(".padfile").length).toBe(12);
    expect(p.root.querySelectorAll(".padfile.full").length).toBe(3);
    await p.type("#kit", "7", "change");
    await p.type("#kit-name", "putj");
    expect(p.$<HTMLInputElement>("#kit-name")!.value).toBe("PUTJ");
    await p.has("#before");
    expect(enabled(p, "#write")).toBe(false);
    for (const need of ["patterns and songs saved", "ready", "other MIDI devices", "ERASE typed"]) expect(p.text("#still")).toContain(need);
    // a playing unit isn't ready
    await p.click("#demo-run");
    await p.click("#look");
    await p.says("#ready", "is playing");
    await p.click("#demo-run");
    // the patterns are saved first
    await p.click("#save-mine");
    await p.click("#demo-dump");
    await p.says("#before", "✓ Saved");
    await sayUpTo(p);
    await p.click("#write");
    await p.says("#written", "choose user Drum Set U07 (PUTJ)");
    await p.says("#written", "until USER is lit, then 007 (three digits)");
    expect(p.$("#before")).toBeNull();
    await p.says("#demo-heard", "the factory sample");
    expect(p.text("#demo-heard")).not.toContain("your sample");
    await p.click("#demo-cycle");
    await until(() => (p.text("#demo-heard").match(/your sample/g) ?? []).length === 3, "all three");
    expect(p.text("#demo-heard")).toContain("44100 Hz, mono, 4000 frames");
    expect(p.text("#demo-heard")).toMatch(/User Drum Set 07: PUTJ, 3 pads/);
    expect(sim.violations).toEqual([]);
    // and all of it taken back
    await p.tab("backup");
    await p.click("#factory-compare");
    await p.has("#factory-differ");
    expect(enabled(p, "#factory-back")).toBe(false);
    await p.click("#factory-alone");
    await p.click("#factory-back");
    await p.says("#factory-end", "put back");
    await p.click("#factory-compare");
    await p.has("#factory-same");
    await p.click("#mine-captured");
    await p.has("#mine-checked");
    expect(enabled(p, "#mine-write")).toBe(false);
    await p.click("#mine-replace"); await p.click("#mine-alone"); await p.click("#mine-write");
    await p.says("#mine-end", "Written and read back");
    await p.click("#demo-mount");
    await p.says("#message", /took up \d+ user file/);
  });
  it("stopped half-way, the page loaded again, run again; the pads wait until it is finished", async () => {
    const stores = await backedUp(), p = await drumSets(stores);
    await p.has("#before");
    await p.click("#skip-mine");
    await sayUpTo(p);
    await p.click("#write");
    await p.says(".writing", "of");
    await until(() => p.t.drumsets.step?.step === "sectors", "the first sector");
    await p.click(".stop");
    await p.says("#write-end", "Stopped.");
    p.end();
    const q = await drumSets(stores, []);
    await q.has("#drumset-stopped");
    expect(q.text("#drumset-stopped")).toContain("Run it again");
    expect(q.$<HTMLInputElement>("#add-wavs")!.disabled).toBe(true);
    await q.click("#skip-mine");
    await sayUpTo(q);
    await q.click("#write");
    await q.says("#written", "Done");
    expect(q.$("#drumset-stopped")).toBeNull();
  });
  it("the unit starts to play in the middle: it stops before the next sector", async () => {
    const p = await drumSets(await backedUp());
    await p.has("#before");
    await p.click("#skip-mine");
    await sayUpTo(p);
    await p.click("#write");
    await until(() => p.t.drumsets.step?.step === "sectors", "the first sector");
    p.m.demoNow!.sim.setRunning(true);
    await p.says("#write-end", "started playing");
  });
  it("a unit whose sounds nothing explains: refused, nothing written", async () => {
    const p = await drumSets(await backedUp()), { sim } = p.m.demoNow!;
    await p.has("#before");
    sim.writeNor(0x1c0010, [0]);
    const was = sim.nor.read(0x80000, 0x200000);
    await p.click("#skip-mine");
    await sayUpTo(p);
    await p.click("#write");
    await p.says("#write-end", "Nothing written");
    expect(sim.nor.read(0x80000, 0x200000)).toEqual(was);
  });
  it("the pads: moved, taken off, a factory sample chosen by hand, a bank of twelve more", async () => {
    const p = await drumSets(await backedUp());
    await p.says("#plan-sum", "3 samples");
    await p.type("[data-row='1'] select", "14", "change");
    await p.says("#bank-perc", "PERC: 1 file");
    await p.says("#plan", "PERC pad 2");
    await p.click("[data-row='14'] button[aria-label^='Take']");
    await p.says("#plan-sum", "2 samples");
    await p.click("#plan button[aria-label^='Change']");
    const sel = p.$<HTMLSelectElement>("#plan select")!, other = [...sel.options].find((o) => o.value !== sel.value)!.value;
    await p.type("#plan select", other, "change");
    await p.says("#plan", "your choice");
    expect(p.text("#plan")).toContain(other);
  });
  it("what can't go in is said: stereo, 8-bit, no audio, too big; and without a backup nothing is planned", async () => {
    const stores = await backedUp();
    for (const [f, note, row] of [[wav("st.wav", 900, 22050, 2), "stereo", "stereo"], [wav("e.wav", 900, 22050, 1, 8), "8-bit", "8-bit"], [["x.txt", Uint8Array.of(1, 2, 3)] as Given, "Take it off", "isn't audio"], [wav("big.wav", 900_000), "Too big to fit", "big.wav"]] as const) {
      const p = await drumSets(stores, [f]);
      await p.says("#plan-note", note);
      expect(p.text(".padfiles")).toContain(row);
      expect(p.$("#before")).toBeNull();
      expect(!!p.$("#convert-all")).toBe(note === "stereo" || note === "8-bit");
      p.end();
      history.replaceState(null, "", "/");
    }
    const p = await drumSets(new MemoryStores());
    await p.says("#plan-note", "No whole ROM backup");
    await p.has("#needs-backup");
  });
});

describe("the ROM backup's files", () => {
  it("32 banks without their sums: written, and then it is whole; deleted only after a question", async () => {
    const stores = await backedUp(undefined, "My SR-18", { sums: false }), p = open({ stores });
    await p.tab("backup");
    await p.click("#backup-sums");
    await p.says("#backup-whole", "Whole and checked");
    await p.click("#backup-files > summary");
    p.$<HTMLDetailsElement>("#backup-files")!.open = true;
    p.$("#backup-files")!.dispatchEvent(new Event("toggle"));
    await p.click("#backup-remove");
    const no = document.querySelector<HTMLElement>("#answer-no")!;
    expect(document.querySelector("#question")!.textContent).toContain("Delete the ROM backup");
    no.click();
    await pass(200);
    expect((await stores.labels()).length).toBe(1);
    await p.click("#backup-remove");
    document.querySelector<HTMLElement>("#answer-yes")!.click();
    await until(() => !p.t.files.status?.bytes, "it is gone");
    expect(await stores.labels()).toEqual([]);
  });
  it("a .tar brought in under this unit's name; a wrong one is refused, and what is there stays", async () => {
    const from = await backedUp(OURS, "x"), tar = new Uint8Array(await new Blob((await dumpTar(from.open("x"))) as BlobPart[]).arrayBuffer()), stores = new MemoryStores(), p = open({ stores });
    await p.tab("backup");
    p.$<HTMLDetailsElement>("#backup-files")!.open = true;
    p.$("#backup-files")!.dispatchEvent(new Event("toggle"));
    await p.type("#unit-name", "Studio / one", "change");
    expect(p.m.label).toBe("Studio - one");
    await p.files("#import-tar", ["b.tar", tar]);
    await p.says("#backup-said", "Imported");
    await p.has("#backup-whole");
    expect((await safetyCopy(stores.open("Studio - one"))).ok).toBe(true);
    const spoiled = tar.slice();
    spoiled[20_000] = spoiled[20_000]! ^ 1;
    await p.files("#import-tar", ["b.tar", spoiled]);
    await p.says("#backup-said", "Not imported");
    expect((await safetyCopy(stores.open("Studio - one"))).ok).toBe(true);
  });
  it("a unit that plays: refused, with STOP at hand; and gone on with after it", async () => {
    const p = open();
    await p.demo();
    await p.press(KEYS.PLAY!);
    await p.tab("backup");
    await p.click("#backup-start");
    await p.has(".playing");
    await p.click("#press-stop");
    await pass(600);
    await p.click("#play-retry");
    await p.says("#backup-state", "checked against");
    p.m.demoNow!.sim.setRunning(true);
    await p.has(".playing");
    expect(p.text("#backup-start")).toContain("Go on");
  });
});

describe("writing back", () => {
  it("a file that isn't one is refused; the ticks are asked for again for another", async () => {
    const p = open();
    await p.demo();
    await p.tab("backup");
    await p.files("#mine-file", ["x.syx", Uint8Array.of(0xf0, 1, 0xf7)]);
    await p.says("#mine-refused", "isn't a saved copy");
    const ok = dumpSyx({ messages: demoDump() } as never);
    await p.files("#mine-file", ["ok.syx", ok]);
    await p.has("#mine-checked");
    await p.click("#mine-replace");
    await p.files("#mine-file", ["ok2.syx", ok]);
    await p.says("#mine-checked", "ok2.syx");
    expect(p.$<HTMLInputElement>("#mine-replace")!.checked).toBe(false);
  });
  it("sectors that nothing explains: refused, and put back only by the typed word and a new tick, exactly those", async () => {
    const p = open({ stores: await backedUp() });
    await p.demo();
    const { sim } = p.m.demoNow!;
    sim.writeNor(0x1c0010, [0]);
    sim.writeNor(0x2a0020, [0x11]);
    await p.tab("backup");
    await p.click("#factory-compare");
    await p.says("#factory-differ", "2 sectors differ");
    await p.click("#factory-alone");
    await p.click("#factory-back");
    await p.says("#factory-anyway", "250 of the 252");
    expect(sim.nor.read(0x1c0010, 1)[0]).toBe(0);
    await p.click("#factory-alone");
    await p.type("#factory-word", putBackWord(1));
    expect(enabled(p, "#factory-anyway-go")).toBe(false);
    await p.type("#factory-word", putBackWord(2));
    await p.click("#factory-anyway-go");
    await p.says("#factory-end", "2 sectors put back");
    expect(sim.nor.read(0x1c0000, MIB)).toEqual(factory(0x1c0000));
    expect(sim.nor.read(0x2a0000, MIB)).toEqual(factory(0x2a0000));
  });
  it("another backup or another unit: a comparison doesn't stand any more", async () => {
    const p = open({ stores: await backedUp() });
    await p.demo();
    p.m.demoNow!.sim.writeNor(0x1c0010, [0]);
    await p.tab("backup");
    await p.click("#factory-compare");
    await p.has("#factory-differ");
    p.m.startDemo("demo-xr20");
    await until(() => !!p.m.face, "the other one");
    await pass(100);
    expect(p.$("#factory-differ")).toBeNull();
  });
});

const next = (p: Hand) => p.click("#next");
/** Through the steps to the one that sends. */
async function toSend(p: Hand, way: "on" | "off", file: () => Promise<void> = () => p.click("#fw-file")) {
  await p.click(`#way-${way}`); await next(p);
  await p.click("#risk"); await next(p);
  await p.click("#own"); await next(p);
  await file(); await next(p);
  if (p.$("#step-sounds.on")) await next(p);
  await p.click("#fw-find"); await next(p);
}
describe("the firmware", () => {
  it("V2.07 on a pretend unit, every byte looked at; torn once and sent again; and the original one back", async () => {
    const p = open();
    await p.type("#demo-kinds", "demo-stock", "change");
    await p.click("#demo-this");
    await toSend(p, "on");
    await p.click("#fw-misjudge");
    await p.click("#send");
    await p.says("#send-state", "All of it was sent");
    await next(p);
    await p.click("#fw-connect");
    await p.says("#landed", "did not land");
    await p.click("#fw-again");
    await p.click("#fw-find"); await next(p);
    await p.click("#send");
    await p.says("#send-state", "All of it was sent");
    await next(p);
    await p.click("#fw-connect");
    await p.says("#landed", "Every byte of V2.07");
    await p.click("#to-panel");
    await p.has("#channels");
    await p.tab("firmware");
    await p.click("#step-choose .head");
    await toSend(p, "off");
    await p.click("#send");
    await p.says("#send-state", "All of it was sent");
    await next(p);
    await p.click("#fw-silent");
    await p.says("#fw-answer", "as it should be");
    expect(p.m.stock).toBe(true);
  });
  it("a unit on its original firmware: its patterns are saved in the steps, and nothing is sent to it for that", async () => {
    const c = cable({ os: "1.02" }), p = open({ cable: c, stores: new MemoryStores() });
    await p.connect();
    await p.says("#trouble", "asked three times");
    await p.tab("firmware");
    await p.click("#way-on"); await next(p);
    await p.click("#risk"); await next(p);
    c.mark();
    await p.click("#save-mine");
    await pass(1000);
    c.sim.sendOutMidi(demoDump());
    await p.says("#captured", "✓ Captured");
    await p.says("#captured", "didn't keep it"); // this browser has only its memory
    expect(c.sent).toEqual([]);
  });
  it("a wrong file is refused in words", async () => {
    const p = open({ cable: cable() });
    await p.mine();
    await p.tab("firmware");
    await p.click("#way-on"); await next(p);
    await p.click("#risk"); await next(p);
    await p.click("#own"); await next(p);
    await p.files("#maker", ["x.syx", Uint8Array.of(0xf0, 1, 0xf7)]);
    await p.says("#fw-said", "neither Alesis");
    expect(enabled(p, "#next")).toBe(false);
  });
  it("before going back: the sounds are checked. All factory; one changed, no way round; a sound ROM it doesn't know, compared with the unit's own", async () => {
    const rom = OURS, c = cable();
    c.sim.writeNor(0, rom);
    const p = open({ cable: c, stores: await backedUp(rom, "My SR-18") });
    await p.mine();
    await p.tab("firmware");
    await p.click("#way-off"); await next(p);
    await p.click("#risk"); await next(p);
    await p.click("#own"); await next(p);
    p.m.install.images = await p.m.install.route.pretendImages(); // Alesis' own file isn't part of any test
    p.m.install.tell();
    await next(p);
    expect(enabled(p, "#next")).toBe(false);
    await p.click("#stock-check"); // a made-up sound ROM isn't SOUNDROM V1.06d
    await p.says("#stock-result", "isn't the one that this page knows");
    expect(p.$("#stock-word")).toBeNull(); // there is a backup to compare with
    await p.click("#stock-own");
    await p.says("#stock-result", "the sounds are the factory ones");
    expect(enabled(p, "#next")).toBe(true);
    c.unplug();
    await pass(500);
    expect(enabled(p, "#next")).toBe(false); // it counts for this connection alone
    c.plug();
    await until(() => p.m.linked, "back");
    c.sim.writeNor(0x90040, [1]);
    await p.click("#stock-check");
    await p.click("#stock-own");
    await p.says("#stock-result", "not the factory ones");
    expect(enabled(p, "#next")).toBe(false);
    await p.click("#to-factory");
    expect(p.$("nav [aria-selected=true]")!.id).toBe("tab-backup");
    p.end();
  });
  it("the demo unit's sounds: changed, checked, put back", async () => {
    const p = open();
    await p.demo();
    await p.tab("firmware");
    await p.click("#way-off"); await next(p);
    await p.click("#risk"); await next(p);
    await p.click("#own"); await next(p);
    await p.click("#fw-file"); await next(p);
    await p.click("#demo-sound");
    await p.click("#stock-check");
    await p.says("#stock-result", "1 of 252 sectors differ");
    await p.click("#demo-sound");
    await p.click("#stock-check");
    await p.says("#stock-result", "the sounds are the factory ones");
    await p.click("#demo-v106d");
    await p.click("#stock-check");
    await p.says("#stock-result", "isn't the one");
  });
});

describe("recovery", () => {
  it("waits while the unit holds a part of an install that broke off", async () => {
    const c = cable();
    c.sim.writeNor(0, OURS);
    localStorage.setItem("sr18-firmware:half-written", "written");
    localStorage.setItem("sr18-firmware:begun", "yes");
    const p = open({ cable: c, stores: await backedUp(OURS, "My SR-18") });
    await p.connect();
    await p.tab("firmware");
    await p.click("#sector-build");
    await p.has("#sector-built");
    expect(enabled(p, "#sector-begin")).toBe(false);
    expect(p.m.recovery.begin(p.m.place!, p.t.sector.built!)).toBe(false);
    await pass(10_000);
    expect(c.sent).toEqual([]);
  });
  it("a sector blanked, made from the backup, sent and compared; nothing else on the tab meanwhile", async () => {
    const p = open({ stores: await backedUp() });
    await p.demo();
    await p.tab("firmware");
    await p.type("#sector", String(0x80000), "change");
    await p.click("#sector-build");
    await p.says("#sector-built", "Sector 1 of 252 (bank 00) is made");
    await p.click("#sector-blank");
    await p.click("#sector-compare");
    await p.says("#sector-said", "differs from");
    await p.click("#sector-begin");
    expect(p.$("#way-on")).toBeNull();
    await p.click("#sector-demo-rec");
    await p.click("#send");
    await p.says("#send-state", "was sent");
    await p.click("#sector-end");
    await until(() => p.m.linked, "it runs again");
    await p.click("#sector-build");
    await p.click("#sector-compare");
    await p.says("#sector-said", "byte for byte");
  });
  it("on a real unit: broken off, it says so on every tab and sends nothing until its owner says that it was off", async () => {
    const c = cable();
    c.sim.writeNor(0, OURS);
    const p = open({ cable: c, stores: await backedUp(OURS, "My SR-18") });
    await p.mine();
    await p.tab("firmware");
    await p.click("#sector-build");
    await p.click("#sector-begin");
    c.sim.powerCycle("REC");
    await pass(1000);
    c.mark();
    await p.click("#send");
    await until(() => c.sent.length > 40, "under way");
    await p.click("#stop"); await p.click("#stop-sure");
    await p.has("#sector-failed");
    const n = c.sent.length;
    await p.click("#sector-again");
    expect(enabled(p, "#send")).toBe(false);
    await p.click("#sector-end");
    await p.tab("sounds");
    await p.has("#recovery-broke");
    // nor may an install go out into what the unit holds of the sector
    const f = p.m.install;
    f.begin("on", false); f.next(); f.walk.tick("risk", true); f.next(); f.walk.tick("own", true); f.next();
    f.images = await f.route.pretendImages(); f.next();
    void f.find();
    await until(() => !!f.said, "the installer's word");
    expect([f.found, f.said!.text]).toEqual([false, expect.stringContaining("A Recovery broke off")]);
    f.begin("on", false);
    await pass(20_000);
    expect(c.sent.length).toBe(n);
    c.sim.powerCycle();
    await p.click("#recovery-was-off");
    await until(() => p.m.linked, "it is asked again");
    expect(p.$("#recovery-broke")).toBeNull();
  });
});
