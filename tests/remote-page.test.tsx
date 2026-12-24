// @vitest-environment happy-dom
/**
 * The Remote panel against the Demo unit (screen and run flag polled, keys pressed, the writer loaded once per
 * connection, PLAY's untested code checked by the run flag after it), its pauses (another holder of the unit's Web
 * Lock, a step of this page, a hidden tab), and the refusals of a sound-ROM read while the unit plays (the Library's
 * live read and Back up ROM, at the start and between banks).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, demoConnection, demoRom, resetDemos } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, binName, dumpStatus } from "../src/rom/dumpstore";
import { FW_CODE, KEYS } from "../src/write/stub";
import { PLAYING } from "../src/write/panel";
import { PLAYING_TEXT, type SimSR18 } from "../src/sim/sim";
import { LOCK_GRACE_MS, UNIT_LOCK, withUnitLock } from "../src/ui/guards";
import { POLL_MS } from "../src/ui/RemotePanelView";
import { enterDemo, openTab, tab } from "./helpers";

let root: HTMLElement;

function mount(stores = new MemoryStores()) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} />, root);
}

function sim(): SimSR18 {
  return demoConnection("demo-v207").sim as SimSR18;
}

beforeEach(() => resetDemos());

afterEach(() => {
  render(null, root);
  root.remove();
  delete (navigator as any).locks; // the own property fakeLocks set: happy-dom's getter (null) shows again
  setVisibility("visible");
  resetDemos();
});

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function button(text: string, exact = false): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => (exact ? x.textContent === text : x.textContent?.includes(text)));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

/** A panel key by its firmware code (the buttons are drawn as the unit lays them out). */
function keyBtn(code: number): HTMLButtonElement {
  const b = root.querySelector(`.sr18 button[data-code="${code}"]`);
  if (!b) throw new Error(`no key ${code} in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

/** The screen's dot-matrix field 0 (8 characters), as drawn. */
const lcd = () => root.querySelector('.lcd-dm[data-field="0"]')?.textContent ?? "";
const text = () => root.textContent!;

function setVisibility(v: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

/** A Web Locks stand-in: `other` holds the unit's lock (another tab, or a job) while true. */
function fakeLocks() {
  const state = { other: false };
  const locks = {
    async request(name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (l: unknown) => Promise<unknown>) {
      expect(name).toBe(UNIT_LOCK);
      if (!state.other) return cb({ name });
      if (opts.ifAvailable) return cb(null);
      return new Promise((resolve, reject) => {
        const t = setInterval(() => {
          if (!state.other) {
            clearInterval(t);
            resolve(cb({ name }));
          }
        }, 10);
        opts.signal?.addEventListener("abort", () => {
          clearInterval(t);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    },
  };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  return state;
}

async function openRemote() {
  mount();
  await enterDemo(root);
  await openTab(root, "Panel");
  await until(() => lcd().includes("Rock 1"));
}

describe("the Remote panel with the Demo unit", () => {
  it("is in the menu and shows the screen and the run flag, read live", async () => {
    await openRemote();
    expect(lcd()).toBe("Rock 1".padEnd(8, " "));
    expect(text()).toContain("stopped");
    expect(text()).toContain("read from the unit 3× a second");
    expect(text()).toContain("Keys change the unit exactly as its own panel does, including erasing and saving.");
    expect(text()).toContain("RECORD SETUP froze the unit twice, so it is never sent.");
    expect(text()).toContain("COUNT and START are the footswitch inputs");
    expect(text()).toContain("connected · screen live");
    expect(text()).toContain("The Demo unit's screen is a simple model");
    // the unit plays from its own panel: the page follows
    sim().setRunning(true);
    await until(() => lcd().startsWith(PLAYING_TEXT));
    expect(text()).toContain("playing");
    sim().setRunning(false);
    await until(() => lcd().startsWith("Rock 1"));
  });

  it("keys: PLAY then STOP through the idle key bytes (no writer, no call), the log, untested keys marked", async () => {
    await openRemote();
    const s = sim();
    expect(KEYS.PLAY).toBe(19);
    expect(KEYS.STOP).toBe(20);
    expect(keyBtn(KEYS.PLAY!).classList.contains("untested")).toBe(false);
    // every key but RECORD SETUP has been tried on a unit (23 Dec 2026): none is drawn untested
    expect(root.querySelectorAll(".sr18 .untested").length).toBe(0);
    // RECORD SETUP is drawn where it is on the unit, but disabled: it is never sent
    const recset = keyBtn(KEYS.RECSET!);
    expect(recset.disabled).toBe(true);
    expect(recset.title).toBe("never sent: it froze the unit twice");
    recset.dispatchEvent(new Event("click", { bubbles: true }));
    expect([...root.querySelectorAll("button.key")].some((b) => /COUNT|START/.test(b.textContent!))).toBe(false);
    keyBtn(KEYS.PLAY!).click();
    await until(() => text().includes("the unit is playing"));
    expect(s.running()).toBe(true);
    await until(() => lcd().startsWith(PLAYING_TEXT));
    keyBtn(KEYS.STOP!).click();
    await until(() => text().includes("the unit stopped"));
    expect(s.running()).toBe(false);
    keyBtn(KEYS.ERASE!).click();
    await until(() => text().includes("Last keys: ERASE ("));
    expect(s.poked.filter(([a]) => a === FW_CODE).length).toBe(0); // no writer for keys
    expect(s.fnCalls).toEqual([]);
    expect(new Set(s.poked.map(([a]) => a))).toEqual(new Set([0x0042ef3e])); // PLAY, STOP, ERASE: all in row 2
    const keyDowns = s.keyEvents.filter(([, w]) => w === "down").map(([c]) => c);
    expect(keyDowns).toEqual([KEYS.PLAY, KEYS.STOP, KEYS.ERASE]);
    expect([...s.ram.slice(0x0042ef3c, 0x0042ef44)]).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0]);
    expect(s.violations).toEqual([]);
    expect(root.textContent).toMatch(/Last keys: ERASE \(\d\d:\d\d:\d\d\) · STOP \(\d\d:\d\d:\d\d\) the unit stopped · PLAY/);
  });

  it("PLAY that does not start a stopped unit is reported; STOP that does not stop it too", async () => {
    await openRemote();
    const s = sim();
    const orig = s.setRunning.bind(s);
    s.setRunning = (on: boolean) => {
      if (!on) orig(on); // the sim's PLAY is ignored, as if code 19 did not start a stopped unit
    };
    keyBtn(KEYS.PLAY!).click();
    await until(() => text().includes("the unit is not playing"));
    s.setRunning = (on: boolean) => {
      if (on) orig(on); // the sim's STOP is ignored, as if code 20 were not STOP
    };
    s.setRunning(true);
    keyBtn(KEYS.STOP!).click();
    await until(() => text().includes("the unit is still playing"));
  });

  it("PLAY (PAUSE) on a playing unit pauses it, and the log says so", async () => {
    await openRemote();
    const s = sim();
    keyBtn(KEYS.PLAY!).click();
    await until(() => text().includes("the unit is playing"));
    keyBtn(KEYS.PLAY!).click();
    await until(() => text().includes("the unit paused"));
    expect(s.running()).toBe(false);
  });

  it("pauses while another holder has the unit's lock, and refuses keys then", async () => {
    const locks = fakeLocks();
    await openRemote();
    locks.other = true;
    await until(() => text().includes("paused: another step or tab holds the unit"));
    keyBtn(KEYS.STOP!).click();
    await until(() => text().includes("Not sent: the unit is busy"), LOCK_GRACE_MS + 3000);
    expect(sim().fnCalls.length).toBe(0);
    locks.other = false;
    await until(() => text().includes("read from the unit 3× a second"));
  });

  it("a job waits out one of the panel's reads instead of being refused (the lock's grace)", async () => {
    const locks = fakeLocks();
    locks.other = true;
    setTimeout(() => (locks.other = false), 100);
    expect(await withUnitLock(async () => "ran")).toBe("ran");
    locks.other = true;
    expect(await withUnitLock(async () => "ran", 0)).toBe("busy");
    locks.other = false;
  });

  it("stops reading while the tab is hidden, and starts again when it is shown", async () => {
    await openRemote();
    const s = sim();
    let sent = 0;
    const send = s.send.bind(s);
    s.send = (m) => {
      sent++;
      send(m);
    };
    setVisibility("hidden");
    await until(() => text().includes("paused while this tab is hidden"));
    await sleep(100);
    const at = sent;
    await sleep(800);
    expect(sent).toBe(at);
    setVisibility("visible");
    await until(() => sent > at + 2);
  });

  it("a unit that stops answering: Live goes off and the reads stop (no retry loop)", async () => {
    await openRemote();
    const s = sim();
    let sent = 0;
    s.send = () => {
      sent++; // nothing comes back: the cable is out
    };
    await until(() => text().includes("didn't answer the panel's screen read"), 8000);
    expect(text()).toContain("Live is off");
    const at = sent;
    await sleep(1000);
    expect(sent).toBe(at);
  });

  it("reads are spaced at least POLL_GAP_MS apart, at most about three a second", async () => {
    await openRemote();
    const s = sim();
    let peeks = 0;
    const send = s.send.bind(s);
    s.send = (m) => {
      peeks++;
      send(m);
    };
    await sleep(2000);
    expect(peeks).toBeLessThanOrEqual(4 * Math.ceil(2000 / POLL_MS) + 4); // four peeks a read
    expect(peeks).toBeGreaterThan(4);
  });

  it("keys are refused while a step of this page holds the unit (a backup)", async () => {
    const locks = fakeLocks();
    await openRemote();
    locks.other = true; // a write, flash or backup in this or another tab: it holds the unit's lock for minutes
    for (const k of [KEYS.STOP!, KEYS.PLAY!, KEYS.ERASE!, KEYS.SAVE!]) {
      keyBtn(k).click();
      await until(() => text().includes("Not sent: the unit is busy"), LOCK_GRACE_MS + 3000);
    }
    expect(sim().fnCalls).toEqual([]);
    locks.other = false;
  });

  it("Live off stops the reads", async () => {
    await openRemote();
    const live = root.querySelector(".remote-head input[type=checkbox]") as HTMLInputElement;
    live.click();
    await until(() => text().includes("Live is off"));
    sim().setRunning(true);
    await sleep(700);
    expect(lcd()).toContain("Rock 1");
  });
});

describe("the Remote panel is drawn as the unit's own panel", () => {
  it("every one of the 48 key codes is drawn once, with its printed label, where it sits", async () => {
    await openRemote();
    const codes = [...root.querySelectorAll(".sr18 button.key")].map((b) => Number((b as HTMLElement).dataset.code));
    expect(codes.length).toBe(48);
    expect([...codes].sort((a, b) => a - b)).toEqual(Array.from({ length: 48 }, (_, i) => i + 1));
    const label = (c: number) => keyBtn(c).getAttribute("aria-label");
    expect(label(KEYS.SONG!)).toBe("PATTERN/SONG");
    expect(label(KEYS.PRESET!)).toBe("PRESET/USER");
    expect(label(KEYS.PATPLAY!)).toBe("PTN PLAY");
    expect(label(KEYS.PAGE_RIGHT!)).toBe("PAGE up");
    expect(label(KEYS.PAGE_LEFT!)).toBe("PAGE down");
    expect(keyBtn(KEYS.REC!).textContent).toBe("REC(ENTER)");
    expect(keyBtn(KEYS.PLAY!).textContent).toBe("PLAY(PAUSE)");
    // the pads: named as printed, 7-12 over 1-6, each with its note letter and number
    expect(label(KEYS.PAD1!)).toBe("Pad 1, Kick");
    expect(label(KEYS.PAD4!)).toBe("Pad 4, HiHat (closed)");
    expect(label(KEYS.PAD6!)).toBe("Pad 6, HiHat (open)");
    expect(label(KEYS.PAD12!)).toBe("Pad 12, Bell");
    expect(keyBtn(KEYS.PAD8!).textContent).toBe("Tom\u00a02F#8"); // the name keeps its number on its line
    const top = (c: number) => parseFloat(keyBtn(c).style.top);
    const left = (c: number) => parseFloat(keyBtn(c).style.left);
    expect(top(KEYS.PAD7!)).toBeLessThan(top(KEYS.PAD1!));
    expect(left(KEYS.PAD1!)).toBeLessThan(left(KEYS.PAD2!));
    expect(Math.abs(left(KEYS.PAD7!) - left(KEYS.PAD1!))).toBeLessThan(0.01);
    // the number keys: 1-5 over 6-0; the dial is drawn turnable (INC and DEC), tried on a unit
    expect(top(KEYS.NUM1!)).toBeLessThan(top(KEYS.NUM6!));
    const knob = root.querySelector(".sr18 .knob")!;
    expect(knob.getAttribute("aria-label")).toContain("Each step is one press of INC or DEC");
    expect(knob.getAttribute("aria-label")).not.toContain("untested");
    expect(knob.getAttribute("role")).toBe("spinbutton");
    expect(root.querySelector(".sr18 .diall")!.textContent).toBe("VALUE / TEMPO");
    // the stacked blocks keep their internal layout: each block's keys are placed inside it
    expect([...root.querySelectorAll(".sr18 .pgroup")].map((g) => g.getAttribute("aria-label"))).toEqual([
      "Screen and dial",
      "Number, pad bank and transport keys",
      "Mode and setup keys",
      "Pads",
    ]);
  });

  it("a pad press is logged by its printed name", async () => {
    await openRemote();
    keyBtn(KEYS.PAD1!).click();
    await until(() => text().includes("Pad 1 Kick ("));
    expect(sim().keyEvents.filter(([, w]) => w === "down").map(([c]) => c)).toEqual([KEYS.PAD1]);
  });

  it("a stock unit: a plain message, and the keys stay off", async () => {
    mount();
    await enterDemo(root, "demo-stock");
    await openTab(root, "Panel");
    await until(() => text().includes("This unit didn't answer the panel's screen read."), 10000);
    expect(text()).toContain("needs the V2.07 firmware");
    expect(text()).not.toContain("connected · screen live");
    expect(keyBtn(KEYS.STOP!).disabled).toBe(true);
    expect(keyBtn(KEYS.STOP!).title).toContain("can't take keys");
  });
});

describe("sound-ROM reads refuse a playing unit", () => {
  it("the Library's live read: refused with the way to STOP, then works once stopped", async () => {
    mount();
    await enterDemo(root);
    sim().setRunning(true);
    await openTab(root, "Sounds");
    await until(() => text().includes("read the lists from the unit itself"));
    button("read the lists from the unit itself").click();
    await until(() => text().includes(PLAYING.replace("the Panel", "")) || text().includes("is playing"));
    expect(root.querySelector(".playing")!.textContent).toContain(PLAYING);
    expect(text()).not.toContain("outside");
    // the link goes to the Remote panel, where STOP stops it
    [...root.querySelectorAll(".playing button")].find((b) => b.textContent === "the Panel")!.dispatchEvent(new Event("click", { bubbles: true }));
    await until(() => !!root.querySelector(".lcd") && lcd().startsWith(PLAYING_TEXT));
    keyBtn(KEYS.STOP!).click();
    await until(() => text().includes("the unit stopped"));
    await openTab(root, "Sounds");
    await until(() => text().includes("read the lists from the unit itself"));
    button("read the lists from the unit itself").click();
    await until(() => text().includes("Samples 14"));
  });

  it("Back up ROM: refused at the start, and stopped at the next sector check when the unit starts playing", async () => {
    const stores = new MemoryStores();
    const store = stores.open(DEMO_LABEL);
    const rom = demoRom();
    for (let b = 2; b < 32; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
      await store.put(binName(b), bank);
    }
    mount(stores);
    await enterDemo(root);
    const s = sim();
    s.setRunning(true);
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Start the backup") || text().includes("Resume the backup"));
    button("the backup").click();
    await until(() => !!root.querySelector(".playing"));
    expect(root.querySelector(".playing")!.textContent).toContain(`Not started. ${PLAYING}`);
    expect((await dumpStatus(store)).done).toBe(30);
    // stopped: the backup starts; the unit starts playing during bank 0, and it stops at that sector's check
    s.setRunning(false);
    button("the backup").click();
    await until(() => [...root.querySelectorAll(".bank.part, .bank.current")].length > 0, 20000);
    s.setRunning(true);
    await until(() => !!root.querySelector(".playing"), 30000);
    expect(root.querySelector(".playing")!.textContent).toContain(`Stopped (Resume carries on from there). ${PLAYING}`);
    let st = await dumpStatus(store);
    expect(st.done).toBe(30); // bank 0 not finished, bank 1 not begun
    expect(st.banks[1]!.bytes).toBe(0);
    expect(s.bank).toBe(0); // the latch put back
    // Resume once stopped: it carries on and both banks come in, the same bytes as the ROM
    s.setRunning(false);
    button("Resume the backup").click();
    await until(() => text().includes("All 32 banks are in."), 60000);
    st = await dumpStatus(store);
    expect(st.done).toBe(32);
    for (const b of [0, 1]) expect(await store.read(binName(b), 0, BANK_BYTES)).toEqual(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
  }, 120000);

  it("Back up ROM: a playing unit that re-latches the bank under the reads and the hash is caught, nothing kept as done", async () => {
    const stores = new MemoryStores();
    const store = stores.open(DEMO_LABEL);
    const rom = demoRom();
    for (let b = 1; b < 32; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
      await store.put(binName(b), bank);
    }
    mount(stores);
    await enterDemo(root);
    const s = sim();
    // The unit as it was found: while it plays, every latch write is followed by the music's own bank (here bank
    // 5), so the reads and the unit's hash of them both see bank 5 and agree.
    const sAny = s as any;
    const pokeOp = sAny.pokeOp.bind(s);
    sAny.pokeOp = (pl: number[]) => {
      pokeOp(pl);
      if (s.running()) s.relatch(5);
    };
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Start the backup") || text().includes("Resume the backup"));
    button("the backup").click();
    await until(() => [...root.querySelectorAll(".bank.part, .bank.current")].length > 0, 20000);
    s.setRunning(true);
    await until(() => !!root.querySelector(".playing"), 30000);
    expect(root.querySelector(".playing")!.textContent).toContain(PLAYING);
    expect((await dumpStatus(store)).done).toBe(31); // bank 0 is not taken as done
    s.setRunning(false);
    button("Resume the backup").click();
    await until(() => text().includes("All 32 banks are in."), 60000);
    expect(await store.read(binName(0), 0, BANK_BYTES)).toEqual(rom.subarray(0, BANK_BYTES)); // the right bytes
  }, 120000);

  it("the Library's live list read: a unit that starts playing mid-read is refused, not misread", async () => {
    mount();
    await enterDemo(root);
    const s = sim();
    const sAny = s as any;
    const pokeOp = sAny.pokeOp.bind(s);
    let latches = 0;
    sAny.pokeOp = (pl: number[]) => {
      pokeOp(pl);
      if (s.bank !== 0 || latches++ > 3) {
        s.setRunning(true);
        s.relatch(7);
      }
    };
    await openTab(root, "Sounds");
    await until(() => text().includes("read the lists from the unit itself"));
    button("read the lists from the unit itself").click();
    await until(() => !!root.querySelector(".playing"), 20000);
    expect(root.querySelector(".playing")!.textContent).toContain(PLAYING);
    expect(text()).not.toContain("outside");
    expect(text()).not.toContain("Samples 14");
  });

  it("a live Library's samples and TSV are refused while the unit plays", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Sounds");
    await until(() => text().includes("read the lists from the unit itself"));
    button("read the lists from the unit itself").click();
    await until(() => text().includes("Samples 14"));
    const s = sim();
    s.setRunning(true);
    let sent = 0;
    const send = s.send.bind(s);
    s.send = (m) => {
      sent++;
      send(m);
    };
    const peeks = () => sent;
    let at = peeks();
    button("WAV").click();
    await until(() => !!root.querySelector(".playing"));
    expect(peeks() - at).toBe(1); // the run flag only
    at = peeks();
    button("Download as TSV").click();
    await until(() => !!root.querySelector(".playing"));
    await sleep(50);
    expect(peeks() - at).toBe(1);
  });
});

function shiftClick(b: HTMLElement) {
  b.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
}

describe("the Panel's screen indicators and lights, from the Demo unit's model", () => {
  const seg = (label: string) => [...root.querySelectorAll(".lcd .seg")].find((e) => e.textContent === label) as HTMLElement | undefined;

  it("the pattern page: the fields, the lit indicators, the faint ones, no key or pad lights and the words beside them", async () => {
    await openRemote();
    await until(() => !!root.querySelector('.lcd-7seg[data-field="3"]')?.textContent?.includes("120"));
    expect(root.querySelector('.lcd-7seg[data-field="2"]')!.textContent).toBe("00");
    expect(seg("PATTERN")!.className).toContain("on");
    expect(seg("SONG")!.className).toContain("off");
    expect(seg("DRUMS")!.className).toContain("on");
    expect(root.querySelector(".lcd-q")!.getAttribute("data-quantize")).toBe("1/16");
    expect(root.querySelectorAll(".lcd-note .seg.on")).toHaveLength(3); // the note and two flags
    expect(text()).toContain("On the unit: PATTERN · pattern 00 · tempo 120 · DRUMS lit (drums selected) · quantize 1/16 · swing OFF");
    // an SR-18 has no key or pad lights (looked at on a unit): none drawn, though the A and pad light bytes are on
    expect(root.querySelectorAll(".sr18 .keyled")).toHaveLength(0);
    expect(keyBtn(KEYS.PAD1!).className).not.toMatch(/light/);
    expect(text()).not.toMatch(/\b(A|PLAY|MUTE|FILL|B) (lit|flashing)\b/);
    expect(keyBtn(KEYS.A!).getAttribute("title")).not.toContain("light");
    expect(keyBtn(KEYS.PAD1!).getAttribute("title")).not.toContain("light");
    // stopped, the TEMPO light still pulses at the tempo on the screen (as on a unit)
    const tempo = [...root.querySelectorAll(".led")].find((l) => l.textContent === "TEMPO")!;
    await until(() => tempo.querySelector(".lamp")!.className.includes("pulse"));
    expect((tempo.querySelector(".lamp") as HTMLElement).style.getPropertyValue("--beat")).toBe("500ms");
    expect(tempo.getAttribute("title")).toContain("playing or stopped");
    // DRUMSET EDITED was seen lit on a unit (25 Dec 2026): its untested tag is gone
    expect([...root.querySelectorAll(".screen-words .tag")].some((g) => g.getAttribute("title")?.includes("DRUMSET EDITED"))).toBe(false);
  });

  it("MUTE held + DRUM: DRUMS flashes (MUTE draws no light); PLAY: the TEMPO light pulses at the tempo", async () => {
    await openRemote();
    const s = sim();
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched"));
    keyBtn(KEYS.DRUM!).click();
    await until(() => seg("DRUMS")?.className.includes("blink") ?? false);
    expect(s.ram[0x42ef00]).toBe(1);
    expect(text()).toContain("DRUMS flashing (drums muted)");
    expect(s.ram[0x42ece8 + 18]).toBe(5); // the firmware's MUTE light state blinks ...
    expect(keyBtn(KEYS.MUTE!).querySelector(".keyled")).toBeNull(); // ... but an SR-18 has no light there
    expect(text()).not.toContain("MUTE flashing");
    button("Release all").click();
    sim().setRunning(true);
    await until(() => !!root.querySelector(".remote .run")?.textContent?.includes("playing"));
    expect(keyBtn(KEYS.PLAY!).querySelector(".keyled")).toBeNull();
    expect(text()).not.toContain("PLAY lit");
    const tempo = [...root.querySelectorAll(".led")].find((l) => l.textContent === "TEMPO")!;
    await until(() => tempo.querySelector(".lamp")!.className.includes("pulse"));
    expect((tempo.querySelector(".lamp") as HTMLElement).style.getPropertyValue("--beat")).toBe("500ms");
    expect(keyBtn(KEYS.PAD1!).className).not.toMatch(/light/);
    sim().setRunning(false);
  });

  it("REC armed on the Demo unit: the REC light flashes", async () => {
    await openRemote();
    sim().recReady = true;
    sim().setRunning(false);
    const rec = [...root.querySelectorAll(".led")].find((l) => l.textContent === "REC")!;
    await until(() => rec.querySelector(".lamp")!.className.includes("flash"));
    expect(rec.getAttribute("title")).toContain("flashing, as the unit said");
    await until(() => text().includes("REC flashing"));
  });
});
