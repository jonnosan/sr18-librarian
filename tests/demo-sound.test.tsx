// @vitest-environment happy-dom
/**
 * M7a: the Demo unit's pads with sound. The sim tells its key events; a pad that goes down plays that pad's factory
 * sound from a complete ROM backup in this browser (Drum Set 59 and bass 29 where the ROM has them, else its first
 * ones; PERC on the Drum Set's pads 13-24), or a click and the note when there is none; on the Panel, through the
 * page's own pad keys. The Sounds tab's decoding and AudioContext are the ones used, and make no sound before a user
 * gesture.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { BANK_BYTES, MemoryStores, NUM_BANKS, binName, type Stores } from "../src/rom/dumpstore";
import { buildRom, demoRomSpec, type RomSpec } from "../src/rom/buildrom";
import { DEMO_LABEL, demoConnection, demoRom, resetDemos } from "../src/ui/connection";
import { KEYS } from "../src/write/stub";
import type { SimSR18 } from "../src/sim/sim";
import {
  DEMO_SOUND_HELP,
  DemoSound,
  FACTORY_BASS,
  FACTORY_KIT,
  NO_ROM_NOTE,
  attachDemoSound,
  completeBackup,
  programPads,
  type PadOut,
} from "../src/ui/demoSound";
import { resetDemoSounds } from "../src/ui/DemoPadSound";
import { RemotePanelView } from "../src/ui/RemotePanelView";
import { HelpView } from "../src/ui/HelpView";
import { audioContext, pcmBuffer } from "../src/ui/LibraryView";
import type { Sample } from "../src/rom/soundrom";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 8000, what = () => "") {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; ${what()}`);
    await sleep(10);
  }
}

/** A ROM like the factory one where it matters here: 60 Drum Sets (59 is Rock06, 24 pads) and 30 basses. */
function factoryLikeRom(): Uint8Array {
  const spec: RomSpec = demoRomSpec();
  spec.tables = { ...spec.tables, bass: 0x8c000 };
  const drum = Array.from({ length: FACTORY_KIT + 1 }, (_, i) => ({ name: `Kit${i}`, npads: 1, pads: ["DemoCrsh"] }));
  const pads = ["DemoKik1", "DemoSnr1", "DemoRim", "DemoHat", "DemoHat", "DemoOHat", "DemoTom", "DemoTom", "DemoTom", "DemoCrsh", "DemoBell", "DemoBell"];
  // PERC: pad 13 DemoClap, pad 14 empty, the rest DemoBell
  drum[FACTORY_KIT] = { name: "Rock06", npads: 24, pads: [...pads, "DemoClap", "", ...Array(10).fill("DemoBell")] };
  const bass = Array.from({ length: FACTORY_BASS + 1 }, (_, i) => ({ name: `Bass${i}`, npads: 1, pads: ["DemoKik2"] }));
  bass[FACTORY_BASS] = { name: "MiniBas1", npads: 1, pads: ["DemoBas1"] };
  spec.programs = { ...spec.programs, drum, bass };
  return buildRom(spec);
}

async function storeRom(stores: MemoryStores, label: string, rom: Uint8Array, banks = NUM_BANKS): Promise<void> {
  const store = stores.open(label);
  for (let b = 0; b < banks; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(Math.min(b * BANK_BYTES, rom.length), Math.min((b + 1) * BANK_BYTES, rom.length)));
    await store.put(binName(b), bank);
  }
}

/** A PadOut that records what it was asked to sound. */
function recorder() {
  const heard: string[] = [];
  const out: PadOut = {
    sample(key) {
      heard.push(key);
      return true;
    },
    click() {
      heard.push("click");
      return true;
    },
  };
  return { heard, out };
}

const sim = () => demoConnection("demo-v207").sim as SimSR18;

/** A finger on a key of the Demo unit for 20 ms (its debounce takes it), then off. */
async function tap(s: SimSR18, key: string) {
  s.finger(key, true);
  await sleep(8);
  s.scan();
  s.finger(key, false);
  await sleep(40);
  s.scan();
}

beforeEach(() => {
  resetDemos();
  resetDemoSounds();
});
afterEach(() => resetDemos());

describe("the sim tells its key events", () => {
  it("onKey: each key down and up the app takes, with the layer the pads play; a failing listener changes nothing", async () => {
    const s = sim();
    const got: [number, boolean, number][] = [];
    s.onKey(() => {
      throw new Error("a broken listener");
    });
    const off = s.onKey((code, down) => got.push([code, down, s.selectedLayer()]));
    await tap(s, "PAD1");
    await tap(s, "PERC"); // selects the PERC layer
    await tap(s, "PAD3");
    off();
    await tap(s, "PAD2");
    expect(got).toEqual([
      [KEYS.PAD1, true, 0],
      [KEYS.PAD1, false, 0],
      [KEYS.PERC, true, 1],
      [KEYS.PERC, false, 1],
      [KEYS.PAD3, true, 1],
      [KEYS.PAD3, false, 1],
    ]);
    expect(s.keyEvents.filter(([, w]) => w === "down").map(([c]) => c)).toEqual([KEYS.PAD1, KEYS.PERC, KEYS.PAD3, KEYS.PAD2]);
  });
});

describe("which sound a pad plays", () => {
  it("programPads reads the pads in order, repeats and empty pads kept; past the table is null", async () => {
    const rom = factoryLikeRom();
    const read = async (off: number, n: number) => rom.slice(off, off + n);
    const kit = await programPads(read, "drum", FACTORY_KIT);
    expect(kit?.name).toBe("Rock06");
    expect(kit?.pads.length).toBe(24);
    expect(kit?.pads.slice(3, 6)).toEqual(["DemoHat", "DemoHat", "DemoOHat"]);
    expect(kit?.pads[13]).toBe("");
    expect((await programPads(read, "bass", FACTORY_BASS))?.name).toBe("MiniBas1");
    const demo = demoRom();
    const dread = async (off: number, n: number) => demo.slice(off, off + n);
    expect(await programPads(dread, "drum", FACTORY_KIT)).toBeNull();
    expect((await programPads(dread, "drum", 0))?.pads).toEqual(["DemoKik1", "DemoSnr1", "DemoHat", "DemoOHat", "DemoClap", "DemoTom", "DemoRim", "DemoCrsh"]);
  });

  it("a backup counts only with all 32 banks; another unit's before the Demo unit's own", async () => {
    const stores = new MemoryStores();
    await storeRom(stores, "half", demoRom(), 31);
    expect(await completeBackup(stores)).toBeNull();
    await storeRom(stores, DEMO_LABEL, demoRom());
    expect(await completeBackup(stores)).toBe(DEMO_LABEL);
    await storeRom(stores, "My SR-18", demoRom());
    expect(await completeBackup(stores)).toBe("My SR-18");
  });

  it("no backup: every pad clicks and the note says how to hear the demo", async () => {
    const { heard, out } = recorder();
    const ds = new DemoSound(new MemoryStores(), out);
    expect(await ds.press(0, 1)).toBe("click");
    expect(ds.state).toEqual({ kind: "none", why: null });
    expect(heard).toEqual(["click"]);
    const none = new DemoSound(null, out);
    expect(await none.press(2, 5)).toBe("click");
    expect(NO_ROM_NOTE).toBe("no sound ROM in this browser: import one (Backup & restore) to hear the demo");
    expect(DEMO_SOUND_HELP).toContain("not the real firmware: an emulator of the SR-18's processor isn't practical here");
  });

  it("Help says the Demo unit is a model, not the real firmware (the Demo note points there)", () => {
    const host = document.createElement("div");
    render(<HelpView />, host);
    expect(host.querySelector("#help-demo")?.textContent).toContain(DEMO_SOUND_HELP);
    render(null, host);
  });

  it("a factory-like backup: DRUMS pads 1-12, PERC pads 13-24 (an empty pad clicks), BASS its one sound", async () => {
    const stores = new MemoryStores();
    await storeRom(stores, "My SR-18", factoryLikeRom());
    const { heard, out } = recorder();
    const ds = new DemoSound(stores, out);
    expect(await ds.press(0, 1)).toBe("sample"); // DemoKik1
    expect(await ds.press(0, 3)).toBe("sample"); // DemoRim: its first sample
    expect(await ds.press(1, 1)).toBe("sample"); // PERC pad 1 = the Drum Set's pad 13, DemoClap
    expect(await ds.press(1, 2)).toBe("click"); // pad 14 is empty
    expect(await ds.press(2, 7)).toBe("sample"); // MiniBas1's DemoBas1
    expect(heard).toEqual(["de000001", "de000009", "de000007", "click", "de00000b"]);
    expect(ds.state).toEqual({ kind: "rom", label: "My SR-18", drumSet: "Rock06", bass: "MiniBas1" });
    expect(ds.last).toEqual({ pad: 7, layer: 2, sound: "DemoBas1" });
  });

  it("the Demo unit's own made-up ROM: its first Drum Set, whose 8 pads are all it has", async () => {
    const stores = new MemoryStores();
    await storeRom(stores, DEMO_LABEL, demoRom());
    const { heard, out } = recorder();
    const ds = new DemoSound(stores, out);
    expect(await ds.press(0, 2)).toBe("sample");
    expect(await ds.press(0, 9)).toBe("click");
    expect(await ds.press(1, 1)).toBe("click");
    expect(heard).toEqual(["de000003", "click", "click"]);
    expect(ds.state).toMatchObject({ drumSet: "DemoKit1", bass: "DemoBass" });
  });

  it("attachDemoSound plays the pad the Demo unit takes, on the layer it has selected; other keys play nothing", async () => {
    const stores = new MemoryStores();
    await storeRom(stores, "My SR-18", factoryLikeRom());
    const { heard, out } = recorder();
    const ds = new DemoSound(stores, out);
    const s = sim();
    const off = attachDemoSound(s, ds);
    await tap(s, "PAD2");
    await tap(s, "STOP");
    await tap(s, "PERC");
    await tap(s, "PAD1");
    await until(() => heard.length === 2, 3000, () => JSON.stringify(heard));
    off();
    await tap(s, "PAD1");
    await sleep(50);
    expect(heard).toEqual(["de000003", "de000007"]);
  });
});

describe("on the Panel", () => {
  let root: HTMLElement;
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  async function panel(stores: Stores) {
    const conn = demoConnection("demo-v207");
    root = document.createElement("div");
    document.body.append(root);
    render(<RemotePanelView conn={conn} busy={false} status="" stores={stores} />, root);
    await until(() => !!root.querySelector(".ds-note") && !root.querySelector(".ds-note")!.textContent!.includes("looking"), 8000, () => root.textContent!);
    await until(() => !(root.querySelector(`.sr18 button[data-code="${KEYS.PAD1}"]`) as HTMLButtonElement).disabled, 8000, () => root.textContent!);
    return conn;
  }

  it("no backup: the note, and the page's own pad key gives the click", async () => {
    await panel(new MemoryStores());
    const note = root.querySelector(".ds-note")!.textContent!;
    expect(note).toContain(NO_ROM_NOTE);
    expect(note).toContain("Not the real firmware");
    (root.querySelector(`.sr18 button[data-code="${KEYS.PAD1}"]`) as HTMLButtonElement).click();
    await until(() => root.querySelector(".ds-last")?.textContent?.includes("pad 1 on DRUMS, a click") ?? false, 5000, () => root.textContent!);
  });

  it("with a complete backup: where the sounds come from, and the pad pressed plays its sound", async () => {
    const stores = new MemoryStores();
    await storeRom(stores, "My SR-18", factoryLikeRom());
    await panel(stores);
    const note = root.querySelector(".ds-note")!.textContent!;
    expect(note).toContain("Drum Set Rock06");
    expect(note).toContain("bass MiniBas1");
    expect(note).toContain("“My SR-18”");
    (root.querySelector(`.sr18 button[data-code="${KEYS.PAD2}"]`) as HTMLButtonElement).click();
    await until(() => root.querySelector(".ds-last")?.textContent?.includes("pad 2 on DRUMS, DemoSnr1") ?? false, 5000, () => root.textContent!);
  });

  it("a real unit gets no demo sound", async () => {
    const conn = { ...demoConnection("demo-v207"), kind: "midi" as const, sim: undefined };
    root = document.createElement("div");
    document.body.append(root);
    render(<RemotePanelView conn={conn} busy={false} status="" stores={new MemoryStores()} />, root);
    await sleep(50);
    expect(root.querySelector(".ds-note")).toBeNull();
  });
});

describe("the Sounds tab's audio code, shared", () => {
  afterEach(() => {
    delete (globalThis as any).AudioContext;
    delete (navigator as any).userActivation;
  });

  it("pcmBuffer: 16-bit little-endian PCM as floats, by channel; nothing for no frames", () => {
    const made: { ch: number; n: number; rate: number; data: Float32Array[] }[] = [];
    const ctx = {
      createBuffer(ch: number, n: number, rate: number) {
        const data = Array.from({ length: ch }, () => new Float32Array(n));
        made.push({ ch, n, rate, data });
        return { getChannelData: (c: number) => data[c] } as unknown as AudioBuffer;
      },
    } as unknown as BaseAudioContext;
    const s = { id: "x", channels: 2, rate: 22050 } as Sample;
    // frames: (L 0x4000, R -0x8000), (L 0x0001, R 0x7fff)
    const pcm = Uint8Array.from([0x00, 0x40, 0x00, 0x80, 0x01, 0x00, 0xff, 0x7f]);
    expect(pcmBuffer(ctx, s, pcm)).not.toBeNull();
    expect(made[0]).toMatchObject({ ch: 2, n: 2, rate: 22050 });
    expect([...made[0]!.data[0]!]).toEqual([0.5, 1 / 32768]);
    expect([...made[0]!.data[1]!]).toEqual([-1, 32767 / 32768]);
    expect(pcmBuffer(ctx, s, new Uint8Array(3))).toBeNull();
  });

  it("audioContext: none without Web Audio, and none before the page has had a user gesture", () => {
    delete (globalThis as any).AudioContext;
    expect(audioContext()).toBeNull();
    let made = 0;
    (globalThis as any).AudioContext = class {
      state = "running";
      constructor() {
        made++;
      }
    };
    Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: false }, configurable: true });
    expect(audioContext()).toBeNull();
    expect(made).toBe(0);
    Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: true }, configurable: true });
    const a = audioContext();
    expect(a).not.toBeNull();
    expect(audioContext()).toBe(a); // one for the page
    expect(made).toBe(1);
  });
});
