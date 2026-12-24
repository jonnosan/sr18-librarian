// @vitest-environment happy-dom
/**
 * W6: the strip under the status line on every tab but the Panel, against the Demo unit: the screen and the transport
 * follow the unit, its keys drive it, "show the whole panel" opens the full drawing over the tab with the same reads
 * (one poller, never two), the reads stop while the browser tab is hidden, a long job shows as "busy" with the keys
 * dimmed and nothing sent, and there is no strip (and no read) before V2.07 has answered. The slot for the layers'
 * MIDI channels in the Panel.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, demoConnection, demoRom, resetDemos } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, binName } from "../src/rom/dumpstore";
import { KEYS } from "../src/write/stub";
import { PLAYING_TEXT, type SimSR18 } from "../src/sim/sim";
import { PanelPoller } from "../src/ui/panelPoll";
import { RemotePanelView } from "../src/ui/RemotePanelView";
import { STRIP_KEYS } from "../src/ui/PanelStrip";
import { enterDemo, openTab } from "./helpers";

let root: HTMLElement;
/** The pollers running now (started and not stopped). */
let running: Set<PanelPoller>;
/** The most pollers that ran at once in this test. */
let most = 0;
let starts = 0;

function mount(stores = new MemoryStores()) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} />, root);
}

const sim = (id = "demo-v207") => demoConnection(id).sim as SimSR18;

beforeEach(() => {
  resetDemos();
  running = new Set();
  most = 0;
  starts = 0;
  const start = PanelPoller.prototype.start;
  const stop = PanelPoller.prototype.stop;
  vi.spyOn(PanelPoller.prototype, "start").mockImplementation(function (this: PanelPoller) {
    starts++;
    running.add(this);
    most = Math.max(most, running.size);
    return start.call(this);
  });
  vi.spyOn(PanelPoller.prototype, "stop").mockImplementation(function (this: PanelPoller) {
    running.delete(this);
    return stop.call(this);
  });
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.restoreAllMocks();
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

function setVisibility(v: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

const strip = () => root.querySelector("header .strip") as HTMLElement | null;
const stripLcd = () => strip()?.querySelector('.lcd-dm[data-field="0"]')?.textContent ?? "";
const stripKey = (code: number) => strip()!.querySelector(`button.key[data-code="${code}"]`) as HTMLButtonElement;
const toggle = () => strip()!.querySelector("button.strip-toggle") as HTMLButtonElement;

describe("the strip on every tab", () => {
  it("is not on the Panel tab; on the others it shows the screen and follows the unit", async () => {
    mount();
    await enterDemo(root);
    expect(root.querySelector(".sr18")).not.toBeNull(); // the Panel tab: the whole panel, no strip
    expect(strip()).toBeNull();
    for (const t of ["Sounds", "Drum Sets", "Backup & restore", "Firmware", "MIDI log", "Help"]) {
      await openTab(root, t);
      expect(strip(), t).not.toBeNull();
    }
    await openTab(root, "Sounds");
    await until(() => stripLcd().includes("Rock 1"));
    expect(strip()!.textContent).toContain("stopped");
    // the transport as the panel draws it: REC, PLAY (PAUSE), STOP
    expect(STRIP_KEYS.map((k) => k.code)).toEqual([KEYS.REC, KEYS.PLAY, KEYS.STOP]);
    expect(stripKey(KEYS.PLAY!).textContent).toBe("PLAY(PAUSE)");
    sim().setRunning(true);
    await until(() => stripLcd().startsWith(PLAYING_TEXT));
    expect(strip()!.textContent).toContain("playing");
    expect(most).toBe(1);
  });

  it("its PLAY and STOP keys drive the unit, from the mouse or the keyboard", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Help");
    await until(() => stripLcd().includes("Rock 1"));
    await until(() => !stripKey(KEYS.PLAY!).disabled);
    stripKey(KEYS.PLAY!).click(); // Enter or Space on a focused button is a click
    await until(() => sim().running());
    await until(() => stripLcd().startsWith(PLAYING_TEXT));
    stripKey(KEYS.STOP!).click();
    await until(() => !sim().running());
    const downs = sim().keyEvents.filter(([, w]) => w === "down").map(([c]) => c);
    expect(downs).toEqual([KEYS.PLAY, KEYS.STOP]);
  });

  it("show the whole panel opens the full drawing over the tab, on the same reads: one poller", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Sounds");
    await until(() => stripLcd().includes("Rock 1"));
    expect(root.querySelector(".sr18")).toBeNull();
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    toggle().click();
    await until(() => !!root.querySelector(".strip-over .sr18"));
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.textContent).toContain("hide the whole panel");
    const before = starts;
    sim().setRunning(true);
    await until(() => (root.querySelector('.strip-over .lcd-dm[data-field="0"]')?.textContent ?? "").startsWith(PLAYING_TEXT));
    await sleep(400);
    expect(running.size).toBe(1);
    expect(most).toBe(1);
    expect(starts).toBe(before); // opening it started no second poller
    // Escape with no key held hides it
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await until(() => !root.querySelector(".strip-over"));
    // the Panel tab has its own whole panel: the strip goes, the reads go on
    toggle().click();
    await until(() => !!root.querySelector(".strip-over"));
    await openTab(root, "Panel");
    expect(root.querySelector(".strip-over")).toBeNull();
    expect(strip()).toBeNull();
    expect(root.querySelectorAll(".sr18").length).toBe(1);
    expect(most).toBe(1);
  });

  it("stops reading while the browser tab is hidden, as the Panel does", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "MIDI log");
    await until(() => stripLcd().includes("Rock 1"));
    expect(running.size).toBe(1);
    setVisibility("hidden");
    await until(() => running.size === 0);
    expect(strip()!.textContent).toContain("paused while this tab is hidden");
    const s = sim();
    let sent = 0;
    const send = s.send.bind(s);
    s.send = (m) => {
      sent++;
      send(m);
    };
    await sleep(800);
    expect(sent).toBe(0);
    setVisibility("visible");
    await until(() => running.size === 1);
  });

  it("while a backup runs: says so, its keys are dimmed, and it reads and sends nothing", async () => {
    const stores = new MemoryStores();
    const store = stores.open(DEMO_LABEL);
    const rom = demoRom();
    for (let b = 0; b < 30; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, Math.min((b + 1) * BANK_BYTES, rom.length)));
      await store.put(binName(b), bank);
    }
    mount(stores);
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent?.includes("Resume the backup")));
    ([...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Resume the backup")) as HTMLButtonElement).click();
    await until(() => !!strip()?.textContent?.includes("busy: backing up"));
    expect(running.size).toBe(0);
    for (const k of STRIP_KEYS) {
      expect(stripKey(k.code).disabled).toBe(true);
      expect(stripKey(k.code).title).toContain("busy: backing up");
    }
    const downs = () => sim().keyEvents.filter(([, w]) => w === "down").length;
    const was = downs();
    stripKey(KEYS.PLAY!).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await openTab(root, "Sounds");
    expect(strip()!.textContent).toContain("busy: backing up");
    expect(downs()).toBe(was);
    await until(() => !strip()?.textContent?.includes("busy"), 20000);
    await until(() => running.size === 1);
  }, 30000);

  it("is not drawn, and nothing is read, before V2.07 has answered (a unit on stock)", async () => {
    mount();
    await enterDemo(root, "demo-stock");
    for (const t of ["Firmware", "Sounds", "MIDI log", "Help"]) {
      await openTab(root, t);
      expect(strip(), t).toBeNull();
    }
    await sleep(400);
    expect(starts).toBe(0);
  });

  it("keeps to a 390 px window: it wraps, it never asks for a fixed width", async () => {
    const css = readFileSync(join(process.cwd(), "src/ui/styles.css"), "utf8");
    const strips = css.slice(css.indexOf("/* W6: the strip"));
    expect(strips).toMatch(/\.strip \{[^}]*flex-wrap: wrap/);
    expect(strips).not.toMatch(/(?<!max-|min-)width: \d{3,}px/);
  });
});

describe("the Panel's slot for the layers' MIDI channels", () => {
  it("draws what is given as layerChannels under the screen's words", async () => {
    root = document.createElement("div");
    document.body.append(root);
    render(<RemotePanelView conn={demoConnection("demo-v207")} busy={false} status="" layerChannels={<p id="lc">layers</p>} />, root);
    await until(() => !!root.querySelector("#lc"));
    const words = root.querySelector(".screen-words")!;
    expect(words.compareDocumentPosition(root.querySelector("#lc")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
