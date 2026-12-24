// @vitest-environment happy-dom
/**
 * Step 4 and Restore against the Demo unit, with a complete backup of it in the (memory) store:
 * - the main flow: WAVs onto pads, the plan and its impact, the gate (skip, check, unplug, ERASE), the write, then
 *   a power-cycle of the Demo unit, after which the host sounds play the new samples and the Drum Set is in its user
 *   memory; before the power-cycle it still plays the factory samples;
 * - a stop part-way, the journal's "run it again" (also after a reload), a slot pinned by hand;
 * - each refusal: no backup, an 8-bit WAV (and its opt-in conversion), a WAV no slot holds, the gate's missing
 *   items, a playing unit, a silent (stock) unit, a foreign sector on the unit, the Demo unit's backup on a real unit;
 * - Restore: a user-memory .syx checked and written back (and anything else refused); the factory sound ROM
 *   compared, then put back after a bank.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { choosePorts, enterDemo, openTab, tab } from "./helpers";
import { DEMO_LABEL, demoConnection, demoDump, demoRom, resetDemos } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { wavBytes } from "../src/formats/wav";
import { InstallJournal } from "../src/write/journal";
import { RUNNING } from "../src/write/stub";
import { FACTORY_JOURNAL, offerPutBackAnyway, putBackWord } from "../src/ui/RestoreView";

let root: HTMLElement;

function mount(stores: MemoryStores) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} demoSpeed={100000} />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
  resetDemos();
  delete (navigator as any).requestMIDIAccess;
  delete (globalThis as any).OfflineAudioContext;
});

async function until(cond: () => boolean, ms = 30000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page ends: ${tail()}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const text = () => root.textContent ?? "";
const tail = () => (root.querySelector("main")?.textContent ?? "").slice(-1500);

function button(label: string, within: ParentNode = root): HTMLButtonElement {
  const b = [...within.querySelectorAll("button")].find((x) => x.textContent?.includes(label));
  if (!b) throw new Error(`no button "${label}" in: ${tail()}`);
  return b as HTMLButtonElement;
}

function byLabel<T extends HTMLElement>(label: string): T {
  const el = root.querySelector(`[aria-label="${label}"]`);
  if (!el) throw new Error(`no "${label}" in: ${tail()}`);
  return el as T;
}

function checkbox(label: string): HTMLInputElement {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.includes(label));
  const box = l?.querySelector("input") as HTMLInputElement | null;
  if (!box) throw new Error(`no checkbox "${label}" in: ${tail()}`);
  return box;
}

function tick(label: string) {
  const box = checkbox(label);
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
}

function type(label: string, value: string) {
  const el = byLabel<HTMLInputElement>(label);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function pick(label: string, files: File[]) {
  const input = byLabel<HTMLInputElement>(label);
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function wav(name: string, frames: number, rate = 22050, ch = 1, bits = 16, seed = 0): File {
  const pcm = new Uint8Array((bits / 8) * ch * frames);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 13 + frames + seed) & 0xff;
  return new File([wavBytes(pcm, rate, ch, bits) as BlobPart], name);
}

/** A complete, checked backup of the Demo unit in the store. */
async function backedUp(stores = new MemoryStores(), label = DEMO_LABEL): Promise<MemoryStores> {
  const store = stores.open(label);
  const rom = demoRom();
  for (let b = 0; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
    await store.put(binName(b), bank);
  }
  await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
  return stores;
}

async function choose(id: string) {
  await enterDemo(root, id);
}

const PADS = () => [wav("a_kick.wav", 3000), wav("b_hat.wav", 1200, 22050, 1, 16, 3), wav("c_vox.wav", 4000, 44100)];

async function toBanks(stores: MemoryStores, files = PADS()) {
  mount(stores);
  await choose("demo-v207");
  await openTab(root, "Drum Sets");
  await until(() => text().includes("4a. Pads"));
  if (files.length) pick("Add WAVs", files);
}

async function passGate(write = "Write to the SR-18") {
  if (!text().includes("✓ captured")) tick("Skip: I don't need");
  button("Check the unit is ready to write").click();
  await until(() => text().includes("✓ V2.07, stopped"));
  tick("I have unplugged every other MIDI source");
  type("Type ERASE", "ERASE");
  await until(() => !button(write).disabled);
}

describe("step 4 with the Demo unit", () => {
  it("pads -> plan -> gate -> write -> power-cycle: the new samples play and the Drum Set is in user memory", async () => {
    const stores = await backedUp();
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    expect(text()).toContain("3 factory slots in");
    expect(text()).toMatch(/about \d+–\d+ min to write/);
    expect(text()).toContain("c_vox.wav");
    expect(text()).toContain("44100 Hz mono");
    expect(text()).toContain("These factory sounds will be replaced");
    // the pads are the unit's grid, named as printed; the files sit on DRUM pads 1-3
    const pads = [...root.querySelectorAll(".padsonly .bankpad")];
    expect(pads.length).toBe(12);
    expect(pads.filter((p) => p.classList.contains("full")).length).toBe(3);
    expect(text()).toContain("DRUM pad 1 (Kick)");
    expect(text()).toContain("DRUM pad 3 (Snare 2)");
    expect(text()).toMatch(/\d+ sounds/);
    expect(text()).toMatch(/\d+ kits/);
    // the Drum Set's number and name
    const kit = byLabel<HTMLSelectElement>("User Drum Set");
    kit.value = "7";
    kit.dispatchEvent(new Event("change", { bubbles: true }));
    type("Drum Set name", "putj");
    await until(() => text().includes("Drum Set U07"));
    expect(byLabel<HTMLInputElement>("Drum Set name").value).toBe("PUTJ");

    expect(button("Write to the SR-18").disabled).toBe(true);
    expect(text()).toContain("Still needed:");
    await passGate();
    button("Write to the SR-18").click();
    await until(() => text().includes("✓ Done."), 60000);
    expect(text()).toContain("choose USER drum set U07 (PUTJ)");
    // done: the gate is gone, the lost user memory is said, and another write can start
    expect(text()).not.toContain("4c. Before writing");
    expect(text()).toContain("This write replaced all user memory");
    expect(text()).toContain("No copy of them was saved in this session.");
    button("Write another Drum Set");
    expect(text()).toContain("✓ written and read back");
    // before a power-cycle the Demo unit still plays its factory samples
    await until(() => text().includes("What the Demo unit plays now"));
    expect(text()).toContain("still the factory sample");
    expect(text()).not.toContain("the new sample (");
    button("Demo: power-cycle the unit").click();
    await until(() => (text().match(/the new sample \(/g) ?? []).length === 3);
    expect(text()).toContain("44100 Hz mono, 4000 frames");
    expect(text()).toMatch(/user Drum Set 07: PUTJ, 3 pads playing/);
    const sim = demoConnection("demo-v207").sim!;
    expect(sim.violations).toEqual([]);
    const j = await new InstallJournal(stores.open(DEMO_LABEL)).load();
    expect(j?.finished && j.restored).toBeTruthy();
  }, 120000);

  it("a stop part-way leaves the journal; run it again (after a reload) finishes", async () => {
    const stores = await backedUp();
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    await passGate();
    button("Write to the SR-18").click();
    // stopped before the first 32 KB piece: the first sector is erased and left part-written
    await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent === "Stop"));
    button("Stop").click();
    await until(() => text().includes("! Stopped."), 60000);
    expect(text()).toContain("may be part-written");
    // the sector in a player's words; its flash address only in the small secondary line
    expect(text()).toMatch(/Sector \d+ of 252 \(bank \d\d\) may be part-written\./);
    expect(text()).not.toMatch(/Sector 0x/);
    expect(text()).toMatch(/\(flash address 0x[0-9A-F]{7}, as jtx-remote and the MIDI log name it\)/);
    await until(() => text().includes("A write stopped part-way"));
    const part = new InstallJournal(stores.open(DEMO_LABEL));
    await part.load();
    expect(part.partWritten().length).toBe(1);
    // its Recovery link opens Recovery on that very sector
    const link = [...root.querySelectorAll("button.link")].filter((x) => x.textContent === "Recovery").pop() as HTMLButtonElement;
    link.click();
    await until(() => text().includes("This is the sector the stopped write named"));
    expect(Number(byLabel<HTMLSelectElement>("Sector").value)).toBe(part.partWritten()[0]);

    // a reload: the page finds the journal and the build it was writing
    render(null, root);
    root.remove();
    mount(stores);
    await choose("demo-v207");
    await openTab(root, "Drum Sets");
    await until(() => text().includes("A write stopped part-way"));
    expect(text()).toContain("Run it again below");
    expect(text()).not.toContain("4b. Plan");
    // and the power was cut mid-program: a piece that is neither erased nor the target's. The journal names the
    // sector, so the run takes it for its own (not another unit's) and finishes it from a read-back.
    demoConnection("demo-v207").sim!.writeNor((part.partWritten()[0] as number) + 0x10, [0x00]);
    await passGate("Run it again");
    button("Run it again").click();
    await until(() => text().includes("✓ Done."), 60000);
    expect(text()).not.toContain("A write stopped part-way");
    button("Demo: power-cycle the unit").click();
    await until(() => (text().match(/the new sample \(/g) ?? []).length === 3);
  }, 120000);

  it("the unit set playing mid-write: stopped before the next sector, and run again", async () => {
    const stores = await backedUp();
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    await passGate();
    button("Write to the SR-18").click();
    await until(() => text().includes("Checking the unit's sound ROM against the backup"), 60000);
    const sim = demoConnection("demo-v207").sim!;
    sim.ram[RUNNING] = 1; // during the scan (read only): the check before the first sector catches it
    await until(() => text().includes("✗ The write stopped"), 60000);
    expect(text()).toContain("the unit started playing");
    sim.ram[RUNNING] = 0;
    await until(() => text().includes("A write stopped part-way"));
    await passGate("Run it again");
    button("Run it again").click();
    await until(() => text().includes("✓ Done."), 60000);
  }, 120000);

  it("a slot changed by hand stays pinned, and the plan follows it", async () => {
    const stores = await backedUp();
    await toBanks(stores, [wav("a_kick.wav", 1000)]);
    await until(() => text().includes("1 sample,"));
    const before = root.querySelector("table.plan tbody tr td:nth-child(3)")!.textContent!;
    button("change").click();
    await until(() => !!root.querySelector('[aria-label="Slot for pad 1"]'));
    const sel = byLabel<HTMLSelectElement>("Slot for pad 1");
    const other = [...sel.options].map((o) => o.value).find((v) => v !== before.trim())!;
    sel.value = other;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    const slot = () => root.querySelector("table.plan tbody tr td:nth-child(3)")!.textContent!;
    await until(() => slot().includes(other) && slot().includes("pinned"));
    button("unpin").click();
    await until(() => !slot().includes("pinned") && slot().includes(before.trim())); // best fit again
  }, 60000);
});

describe("step 4 refusals", () => {
  it("a stereo WAV is not written as it is: the pad says why and offers converting (a unit played one at half pitch)", async () => {
    const stores = await backedUp();
    await toBanks(stores, [wav("a_kick.wav", 3000), wav("s_pad.wav", 900, 22050, 2)]);
    await until(() => text().includes("stereo: written as it is, it played at half pitch"));
    expect(text()).toContain("convert to 22 kHz mono");
    expect(text()).not.toContain("2 samples,");
  });

  it("no ROM backup: nothing is planned", async () => {
    await toBanks(new MemoryStores());
    await until(() => text().includes("No ROM backup in this browser"));
    expect(text()).not.toContain("4c. Before writing");
    expect(text()).toContain("Before you start: writing needs a complete ROM backup of this unit");
  }, 30000);

  it("an 8-bit WAV is not planned until it is converted (opt-in, not parity-checked)", async () => {
    const stores = await backedUp();
    await toBanks(stores, [wav("eight.wav", 2000, 22050, 1, 8)]);
    await until(() => text().includes("8-bit: the SR-18 takes 16-bit samples"));
    expect(text()).toContain("Not planned: DRUM pad 1 (Kick) has eight.wav");
    // a stand-in for WebAudio: 1000 frames of silence at 22050 Hz
    (globalThis as any).OfflineAudioContext = class {
      constructor(_c: number, readonly length: number, readonly sampleRate: number) {}
      async decodeAudioData() {
        return { duration: 1000 / 22050 };
      }
      createBufferSource() {
        return { connect() {}, start() {}, buffer: null };
      }
      get destination() {
        return {};
      }
      async startRendering() {
        const n = this.length;
        return { getChannelData: () => new Float32Array(n) };
      }
    };
    button("Convert all to 22 kHz mono").click();
    await until(() => text().includes("converted in your browser"));
    await until(() => text().includes("1 sample,"));
    expect(text()).toContain("22050 Hz mono");
  }, 60000);

  it("a file that is not audio: said plainly, no convert offered", async () => {
    const stores = await backedUp();
    await toBanks(stores, [new File([new TextEncoder().encode("hello, these are my notes, not audio") as BlobPart], "notes.txt")]);
    await until(() => text().includes("This file isn't audio this page can read. Take it off."));
    expect(text()).toContain("Not planned: DRUM pad 1 (Kick) has notes.wav, not audio this page can read. Take it off.");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent?.includes("convert to 22 kHz mono"))).toBe(false);
  }, 30000);

  it("a file moves to another pad (here a PERC pad), and the plan follows", async () => {
    const stores = await backedUp();
    await toBanks(stores, [wav("a_kick.wav", 1000), wav("b_hat.wav", 1200, 22050, 1, 16, 3)]);
    await until(() => text().includes("2 samples,"));
    const sel = byLabel<HTMLSelectElement>("Move the file on pad 1");
    sel.value = "14";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    const has = (t: string) => [...root.querySelectorAll("button")].some((b) => b.textContent === t);
    await until(() => has("PERC · 1 file") && has("DRUM · 1 file"));
    expect(text()).toContain("PERC pad 2 (on the Snare 1 pad)a_kick.wav");
    await until(() => text().includes("2 samples,"));
  }, 30000);

  it("a WAV bigger than every factory slot", async () => {
    const stores = await backedUp();
    await toBanks(stores, [wav("long.wav", 60000)]);
    await until(() => text().includes("Too big to fit: long.wav ("));
    expect(text()).toContain("The largest factory sample a file can replace is");
    expect(text()).not.toContain("01_long");
  }, 30000);

  it("the gate: a playing unit, a silent unit, and ERASE not typed", async () => {
    const stores = await backedUp();
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    button("Demo: press PLAY").click();
    button("Check the unit is ready to write").click();
    await until(() => text().includes("The unit is playing"));
    button("Demo: press STOP").click();
    tick("Skip: I don't need");
    tick("I have unplugged every other MIDI source");
    button("Check the unit is ready to write").click();
    await until(() => text().includes("✓ V2.07, stopped"));
    type("Type ERASE", "erase");
    expect(button("Write to the SR-18").disabled).toBe(true);
    expect(text()).toContain("ERASE typed");

    await choose("demo-stock");
    await openTab(root, "Drum Sets");
    await until(() => text().includes("4a. Pads"));
    pick("Add WAVs", PADS());
    await until(() => text().includes("3 samples,"));
    await until(() => !text().includes("✓ V2.07, stopped")); // the new unit's view
    button("Check the unit is ready to write").click();
    await until(() => text().includes("The unit does not answer"), 30000);
  }, 120000);

  it("a sector on the unit that is neither the backup's nor a known build's: refused, nothing written", async () => {
    const stores = await backedUp();
    const sim = demoConnection("demo-v207").sim!;
    sim.writeNor(0x1c0010, [0x00]);
    const before = sim.nor.read(0x80000, 0x200000);
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    await passGate();
    button("Write to the SR-18").click();
    await until(() => text().includes("differ from the backup"), 60000);
    expect(text()).toContain("0x01C0000");
    expect(sim.nor.read(0x80000, 0x200000)).toEqual(before);
  }, 120000);
});

describe("a real unit and the Demo unit's backup", () => {
  it("is refused in step 4 and in Restore before anything is sent", async () => {
    const sent: unknown[] = [];
    const port = (id: string, extra: object) => ({
      id, name: "Fake 4i4o", open: async () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, ...extra,
    });
    (navigator as any).requestMIDIAccess = async () => ({
      inputs: new Map([["in1", port("in1", {})]]),
      outputs: new Map([["out1", port("out1", { send: (d: unknown) => sent.push(d) })]]),
      onstatechange: null,
    });
    const stores = new MemoryStores();
    await backedUp(stores, "My SR-18");
    mount(stores);
    await until(() => !!root.querySelector(".start"));
    button("Connect").click();
    await choosePorts(root, "in1", "out1");
    await until(() => text().includes("Go on to the tabs without a check"));
    button("Go on to the tabs without a check").click();
    await until(() => !!root.querySelector("nav.tabs-bar"));
    await openTab(root, "Drum Sets");
    await until(() => text().includes("4a. Pads"));
    pick("Add WAVs", PADS());
    await until(() => text().includes("3 samples,"));
    button("Check the unit is ready to write").click();
    await until(() => text().includes("this is the Demo unit's backup (made-up sounds)"));
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Compare with my backup") && text().includes("Complete:"));
    button("Compare with my backup").click();
    await until(() => (text().match(/the Demo unit's backup \(made-up sounds\)/g) ?? []).length >= 1 && text().includes("Nothing written: this is"));
    expect(sent).toEqual([]);
  }, 60000);
});

describe("Restore with the Demo unit", () => {
  function syxFile(name: string, bytes: Uint8Array) {
    return new File([bytes as BlobPart], name);
  }
  const demoSyx = () => {
    const ms = demoDump();
    const out = new Uint8Array(ms.reduce((a, m) => a + m.length, 0));
    ms.reduce((at, m) => (out.set(m, at), at + m.length), 0);
    return out;
  };

  it("a user-memory .syx: checked, written back and mounted after a power-cycle; anything else refused", async () => {
    mount(new MemoryStores());
    await choose("demo-v207");
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Restore my patterns & songs"));
    pick("User-memory backup file", [syxFile("junk.syx", new Uint8Array([0xf0, 1, 2, 3, 0xf7]))]);
    await until(() => text().includes("junk.syx isn't a saved copy of an SR-18's patterns & songs"));
    expect(text()).not.toContain("Write it to the SR-18");
    pick("User-memory backup file", [syxFile("mine.syx", demoSyx())]);
    await until(() => text().includes("✓ mine.syx contains"));
    expect(text()).toContain("the Setup (3 blocks)");
    expect(button("Write it to the SR-18").disabled).toBe(true);
    tick("Replace ALL user memory");
    tick("Every other MIDI source is unplugged");
    await until(() => !button("Write it to the SR-18").disabled);
    button("Write it to the SR-18").click();
    await until(() => text().includes("✓ Written and read back"), 60000);
    button("Demo: power-cycle the unit").click();
    await until(() => text().includes("mounted 1 user file"));
  }, 120000);

  it("the factory sound ROM: compared, then put back after a bank; the Demo unit's NOR is the backup's again", async () => {
    const stores = await backedUp();
    await toBanks(stores);
    await until(() => text().includes("3 samples,"));
    await passGate();
    button("Write to the SR-18").click();
    await until(() => text().includes("✓ Done."), 60000);
    const sim = demoConnection("demo-v207").sim!;
    expect(sim.nor.read(0x80000, 0x1c0000)).not.toEqual(demoRom().subarray(0x80000, 0x240000));

    await openTab(root, "Backup & restore");
    await until(() => text().includes("Compare with my backup") && text().includes("Complete:"));
    button("Compare with my backup").click();
    await until(() => /\d+ sectors? differs? from your backup/.test(text()), 60000);
    tick("Every other MIDI source is unplugged from the SR-18, and it stays stopped");
    await until(() => !button("Put back the factory sectors").disabled);
    button("Put back the factory sectors").click();
    await until(() => text().includes("put back. Power-cycle"), 60000);
    expect(sim.nor.read(0x80000, 0x1c0000)).toEqual(demoRom().subarray(0x80000, 0x240000));
    const j = await new InstallJournal(stores.open(DEMO_LABEL), FACTORY_JOURNAL).load();
    expect(j?.finished).toBeTruthy();
    button("Compare with my backup").click();
    await until(() => text().includes("matches your backup: nothing to put back"), 60000);
  }, 180000);
});

describe("putting back sectors no known build explains (a bank written some other way)", () => {
  it("the guard refuses; with most sectors matching, typing PUT BACK n puts exactly those back", async () => {
    const stores = await backedUp();
    mount(stores);
    await choose("demo-v207");
    const sim = demoConnection("demo-v207").sim!;
    // as if jtx-remote had written a bank there: two sound-ROM sectors no build of this browser knows
    sim.writeNor(0x1c0010, [0x00]);
    sim.writeNor(0x2a0020, [0x11]);
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Compare with my backup") && text().includes("Complete:"));
    button("Compare with my backup").click();
    await until(() => text().includes("2 sectors differ from your backup"), 60000);
    tick("Every other MIDI source is unplugged from the SR-18, and it stays stopped");
    await until(() => !button("Put back the factory sectors").disabled);
    button("Put back the factory sectors").click();
    await until(() => text().includes("from every build this browser knows"), 60000);
    expect(sim.nor.read(0x1c0010, 1)[0]).toBe(0x00); // nothing written
    expect(text()).toContain("Your backup holds the factory bytes for all 2 of them");
    expect(text()).toContain("250 of 252 sectors match it");
    const anyway = () => button("Put them back anyway");
    expect(anyway().disabled).toBe(true);
    type("Type PUT BACK and the count", "PUT BACK 1"); // the wrong count
    await new Promise((r) => setTimeout(r, 50));
    expect(anyway().disabled).toBe(true);
    type("Type PUT BACK and the count", putBackWord(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(anyway().disabled).toBe(true); // the unplugged tick is asked for again, for this write
    const boxes = [...root.querySelectorAll(".anyway label.check input")] as HTMLInputElement[];
    boxes[0]!.checked = true;
    boxes[0]!.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => !anyway().disabled);
    anyway().click();
    await until(() => text().includes("2 sectors put back. Power-cycle"), 60000);
    // each sector as the backup has it (the Demo ROM, 0xFF past its end)
    const backup = (at: number) => {
      const out = new Uint8Array(0x20000).fill(0xff);
      out.set(demoRom().subarray(at, at + 0x20000));
      return out;
    };
    expect(sim.nor.read(0x1c0000, 0x20000)).toEqual(backup(0x1c0000));
    expect(sim.nor.read(0x2a0000, 0x20000)).toEqual(backup(0x2a0000));
    const j = await new InstallJournal(stores.open(DEMO_LABEL), FACTORY_JOURNAL).load();
    expect(j?.finished).toBeTruthy();
  }, 180000);

  it("a backup whose bytes for a refused sector are not stock (another unit's bank): refused, no override", async () => {
    const stores = await backedUp();
    const store = stores.open(DEMO_LABEL);
    // the backup's bank 1 carries a bank of its own at 0x1C0000 (as another unit's backup could)
    const bank = await store.read(binName(1));
    const other = new Uint8Array(bank);
    other[0xc0010] = (other[0xc0010] ?? 0) ^ 0x5a;
    await store.put(binName(1), other);
    await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
    mount(stores);
    await choose("demo-v207");
    const sim = demoConnection("demo-v207").sim!;
    sim.writeNor(0x1c0010, [0x00]); // and this unit something else there
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Compare with my backup") && text().includes("Complete:"));
    button("Compare with my backup").click();
    await until(() => text().includes("1 sector differs from your backup"), 60000);
    tick("Every other MIDI source is unplugged from the SR-18, and it stays stopped");
    await until(() => !button("Put back the factory sectors").disabled);
    button("Put back the factory sectors").click();
    await until(() => text().includes("from every build this browser knows"), 60000);
    expect(text()).not.toContain("Put them back anyway");
    expect(sim.nor.read(0x1c0010, 1)[0]).toBe(0x00);
  }, 180000);

  it("offered only for refused sectors the report lists, whose backup bytes are stock, with most of the ROM matching", () => {
    const s = (n: number, from = 0x80000) => Array.from({ length: n }, (_, i) => from + i * 0x20000);
    expect(offerPutBackAnyway(s(57), s(57), s(57))).toBe(true);
    expect(offerPutBackAnyway(s(57), s(3), s(57))).toBe(true);
    expect(offerPutBackAnyway(s(57), s(57), s(56))).toBe(false); // one sector's backup bytes are not the factory ones
    expect(offerPutBackAnyway(s(57), s(57), [])).toBe(false);
    expect(offerPutBackAnyway(s(125), s(125), s(125))).toBe(true);
    expect(offerPutBackAnyway(s(126), s(126), s(126))).toBe(false); // half or more differ
    expect(offerPutBackAnyway(s(5), [...s(5), 0x1fe0000], s(6))).toBe(false); // a refused sector the report didn't list
    expect(offerPutBackAnyway(s(5), [], s(5))).toBe(false);
    expect(putBackWord(57)).toBe("PUT BACK 57");
  });
});
