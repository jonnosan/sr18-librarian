// @vitest-environment happy-dom
/**
 * The Remote panel's keys as down and up, the latch (MUTE only), letting go (Release all, Escape, STOP, leaving the
 * view, closing the tab, the unit going silent for 2 s, another holder of the unit, the port going) and the
 * VALUE / TEMPO dial (wheel, arrow keys, drag; steps as INC and DEC presses, coalesced, capped, dropped on STOP),
 * against the Demo unit. Also the key sender alone (panelKeys.ts) over a simulated unit.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { demoConnection, resetDemos, type Connection } from "../src/ui/connection";
import { MemoryStores } from "../src/rom/dumpstore";
import { KEYS, KEY_DOWN, KEY_UP } from "../src/write/stub";
import { SimSR18 } from "../src/sim/sim";
import { SR18 } from "../src/core/monitor";
import { PanelKeys } from "../src/ui/panelKeys";
import { Panel } from "../src/write/panel";
import { DIAL_MAX_PENDING, LATCHABLE } from "../src/ui/panelLayout";
import { UNIT_LOCK } from "../src/ui/guards";

let root: HTMLElement;

function mount() {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={new MemoryStores()} />, root);
}

const sim = () => demoConnection("demo-v207").sim as SimSR18;

beforeEach(() => resetDemos());
afterEach(() => {
  render(null, root);
  root.remove();
  delete (navigator as any).locks;
  resetDemos();
});

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root?.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = () => root.textContent!;

function button(t: string): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(t));
  if (!b) throw new Error(`no button "${t}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}
function keyBtn(code: number): HTMLButtonElement {
  return root.querySelector(`.sr18 button[data-code="${code}"]`) as HTMLButtonElement;
}
const knob = () => root.querySelector(".sr18 .knob") as HTMLElement;

/** The key broadcasts the sim received: ["down", 48], ["up", 48]... */
function broadcasts(s: SimSR18): [string, number][] {
  return s.fnCalls.filter(([, a]) => a === KEY_DOWN || a === KEY_UP).map(([, a, b]) => [a === KEY_DOWN ? "down" : "up", b as number]);
}

function shiftClick(b: HTMLElement) {
  b.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
}

function pointer(b: HTMLElement, type: "pointerdown" | "pointerup", more: Record<string, unknown> = {}) {
  const E = (globalThis as any).PointerEvent ?? MouseEvent;
  b.dispatchEvent(new E(type, { bubbles: true, button: 0, pointerId: 1, ...more }));
}

async function openRemote() {
  mount();
  await until(() => text().includes("not checked"));
  button("Remote panel").click();
  await until(() => !!root.querySelector(".lcd") && root.querySelector(".lcd")!.textContent!.includes("Rock 1"));
}

describe("keys go down and up", () => {
  it("a pointer held on a key: its down when pressed, its up when let go", async () => {
    await openRemote();
    const s = sim();
    pointer(keyBtn(KEYS.BASS!), "pointerdown");
    await until(() => broadcasts(s).length === 1);
    expect(broadcasts(s)).toEqual([["down", KEYS.BASS]]);
    await until(() => keyBtn(KEYS.BASS!).classList.contains("down"));
    await sleep(200);
    expect(broadcasts(s).length).toBe(1); // still held
    pointer(keyBtn(KEYS.BASS!), "pointerup");
    keyBtn(KEYS.BASS!).click(); // the click after the pointer's up is not a second press
    await until(() => broadcasts(s).length === 2);
    await sleep(100);
    expect(broadcasts(s)).toEqual([
      ["down", KEYS.BASS],
      ["up", KEYS.BASS],
    ]);
    expect(s.violations).toEqual([]);
  });
});

describe("the latch", () => {
  it("shift-click holds MUTE: lit, listed as held; clicking it again lets go", async () => {
    await openRemote();
    const s = sim();
    expect([...LATCHABLE]).toEqual([KEYS.MUTE]);
    expect(text()).toContain("Only MUTE, for now.");
    expect(text()).toContain("a held key as a modifier: untested; try MUTE+BASS");
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => broadcasts(s).length === 1);
    await sleep(150);
    expect(broadcasts(s)).toEqual([["down", KEYS.MUTE]]);
    const mute = keyBtn(KEYS.MUTE!);
    expect(mute.classList.contains("latched")).toBe(true);
    expect(mute.getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain("Held: MUTE.");
    expect(text()).toContain("MUTE held (");
    // a chord: BASS pressed while MUTE is held
    keyBtn(KEYS.BASS!).click();
    await until(() => broadcasts(s).length === 3);
    expect(broadcasts(s)).toEqual([
      ["down", KEYS.MUTE],
      ["down", KEYS.BASS],
      ["up", KEYS.BASS],
    ]);
    keyBtn(KEYS.MUTE!).click();
    await until(() => broadcasts(s).length === 4);
    await sleep(100);
    expect(broadcasts(s)[3]).toEqual(["up", KEYS.MUTE]);
    expect(broadcasts(s).length).toBe(4);
    expect(keyBtn(KEYS.MUTE!).classList.contains("latched")).toBe(false);
    expect(text()).toContain("MUTE let go (");
  });

  it("the Latch switch holds MUTE on a plain click; any other key is pressed, not held, and the page says why", async () => {
    await openRemote();
    const s = sim();
    const latch = [...root.querySelectorAll(".hold-bar input[type=checkbox]")][0] as HTMLInputElement;
    latch.click();
    keyBtn(KEYS.BASS!).click();
    await until(() => broadcasts(s).length === 2);
    expect(text()).toContain("BASS was pressed, not held. Only MUTE can be held from the page for now");
    keyBtn(KEYS.MUTE!).click();
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched"));
    expect(broadcasts(s)).toEqual([
      ["down", KEYS.BASS],
      ["up", KEYS.BASS],
      ["down", KEYS.MUTE],
    ]);
  });

  it("Release all and Escape let go", async () => {
    await openRemote();
    const s = sim();
    expect(button("Release all").disabled).toBe(true);
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched") && !button("Release all").disabled);
    button("Release all").click();
    await until(() => broadcasts(s).length === 2);
    expect(broadcasts(s)[1]).toEqual(["up", KEYS.MUTE]);
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => broadcasts(s).length === 3);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await until(() => broadcasts(s).length === 4);
    expect(broadcasts(s)[3]).toEqual(["up", KEYS.MUTE]);
    expect(text()).toContain("Escape: the page let go of every held key");
  });

  it("STOP lets go of MUTE before STOP goes out", async () => {
    await openRemote();
    const s = sim();
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => broadcasts(s).length === 1);
    keyBtn(KEYS.STOP!).click();
    await until(() => broadcasts(s).length === 4);
    expect(broadcasts(s)).toEqual([
      ["down", KEYS.MUTE],
      ["up", KEYS.MUTE],
      ["down", KEYS.STOP],
      ["up", KEYS.STOP],
    ]);
  });

  it("leaving the view and closing the tab let go", async () => {
    await openRemote();
    const s = sim();
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => broadcasts(s).length === 1);
    button("1 Check").click();
    await until(() => broadcasts(s).length === 2);
    expect(broadcasts(s)[1]).toEqual(["up", KEYS.MUTE]);
    button("Remote panel").click();
    await until(() => !!keyBtn(KEYS.MUTE!) && !keyBtn(KEYS.MUTE!).disabled);
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => broadcasts(s).length === 3);
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched"));
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    // A closing page runs no more of its own code: the up went out during the event itself, so no question.
    expect(broadcasts(s).length).toBe(4);
    expect(broadcasts(s)[3]).toEqual(["up", KEYS.MUTE]);
    expect(e.defaultPrevented).toBe(false);
    const e2 = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e2);
    expect(e2.defaultPrevented).toBe(false); // nothing held: no question
  });

  it("a unit that stops answering for 2 s: the page lets go and says so", async () => {
    await openRemote();
    const s = sim();
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched"));
    s.send = () => undefined; // the cable is out: nothing comes back
    await until(() => text().includes("The unit hasn't answered for 2 s, so the page let go of MUTE"), 10000);
    expect(text()).toContain("If the unit didn't hear it, press MUTE on the unit.");
    await until(() => !keyBtn(KEYS.MUTE!).classList.contains("latched"));
  }, 20000);

  it("another holder of the unit: the page tries to let go, and says it couldn't", async () => {
    await openRemote();
    const s = sim();
    shiftClick(keyBtn(KEYS.MUTE!));
    await until(() => keyBtn(KEYS.MUTE!).classList.contains("latched"));
    const state = { other: true };
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        async request(name: string, opts: { ifAvailable?: boolean; signal?: AbortSignal }, cb: (l: unknown) => Promise<unknown>) {
          expect(name).toBe(UNIT_LOCK);
          if (!state.other) return cb({ name });
          if (opts.ifAvailable) return cb(null);
          return new Promise((_, reject) => opts.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
        },
      },
    });
    await until(() => text().includes("MUTE couldn't be let go: the unit is busy"), 6000);
    expect(broadcasts(s)).toEqual([["down", KEYS.MUTE]]);
    state.other = false;
  });
});

describe("the VALUE / TEMPO dial", () => {
  it("the mouse wheel and the arrow keys: one INC or DEC press a step", async () => {
    await openRemote();
    const s = sim();
    const k = knob();
    k.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    k.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    await until(() => broadcasts(s).length === 4);
    expect(broadcasts(s)).toEqual([
      ["down", KEYS.INC],
      ["up", KEYS.INC],
      ["down", KEYS.INC],
      ["up", KEYS.INC],
    ]);
    k.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await until(() => broadcasts(s).length === 6);
    expect(broadcasts(s).slice(4)).toEqual([
      ["down", KEYS.DEC],
      ["up", KEYS.DEC],
    ]);
    // a trackpad's small deltas add up to a step
    for (let i = 0; i < 6; i++) k.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, bubbles: true, cancelable: true }));
    await until(() => broadcasts(s).length === 8);
    expect(broadcasts(s)[6]).toEqual(["down", KEYS.INC]);
  });

  it("waiting steps are shown; STOP drops them", async () => {
    await openRemote();
    const s = sim();
    // slow the unit so that steps wait
    const send = s.send.bind(s);
    s.send = (m) => setTimeout(() => send(m), 60);
    for (let i = 0; i < 6; i++) knob().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    await until(() => !!root.querySelector(".dial-pending"));
    expect(text()).toMatch(/Dial: \d steps? up \(INC\) waiting, sent one at a time as the unit answers/);
    expect(knob().getAttribute("aria-valuetext")).toMatch(/steps? up \(INC\) waiting/);
    keyBtn(KEYS.STOP!).click();
    await until(() => text().includes("dropped (STOP)"));
    await until(() => broadcasts(s).some(([w, c]) => w === "up" && c === KEYS.STOP), 10000);
    const incs = broadcasts(s).filter(([w, c]) => w === "down" && c === KEYS.INC).length;
    expect(incs).toBeLessThan(6);
    expect(root.querySelector(".dial-pending")).toBeNull();
  });

  it("dragging round it turns it", async () => {
    await openRemote();
    const s = sim();
    const k = knob();
    k.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => 0 }) as DOMRect;
    const E = (globalThis as any).PointerEvent ?? MouseEvent;
    k.dispatchEvent(new E("pointerdown", { bubbles: true, button: 0, pointerId: 7, clientX: 50, clientY: 0 }));
    // a quarter turn clockwise, in small moves: 90 degrees is 3 steps
    for (let a = -90 + 10; a <= 0; a += 10) {
      const r = (a * Math.PI) / 180;
      k.dispatchEvent(new E("pointermove", { bubbles: true, pointerId: 7, clientX: 50 + 50 * Math.cos(r), clientY: 50 + 50 * Math.sin(r) }));
    }
    k.dispatchEvent(new E("pointerup", { bubbles: true, pointerId: 7 }));
    await until(() => broadcasts(s).length === 6);
    expect(broadcasts(s).filter(([w]) => w === "down").map(([, c]) => c)).toEqual([KEYS.INC, KEYS.INC, KEYS.INC]);
  });
});

describe("the key sender alone", () => {
  function conn(): { c: Connection; s: SimSR18; ctl: AbortController } {
    const s = new SimSR18({ os: "V2.07", strict: false, realtime: true });
    const ctl = new AbortController();
    const c: Connection = { kind: "demo", port: s, unit: new SR18(s), sim: s, signal: ctl.signal, end: () => undefined };
    return { c, s, ctl };
  }
  const idle = async (k: PanelKeys) => {
    for (let i = 0; i < 200 && (k.state().sending || k.state().pending); i++) await sleep(20);
    await sleep(30);
  };

  it("steps add up as one count, a step back cancels one on, and at most DIAL_MAX_PENDING wait", async () => {
    const { c, s } = conn();
    const k = new PanelKeys(c);
    k.turn(5);
    k.turn(-2);
    await idle(k);
    expect(broadcasts(s).filter(([w]) => w === "down").map(([, x]) => x)).toEqual([KEYS.INC, KEYS.INC, KEYS.INC]);
    k.turn(50);
    // at most DIAL_MAX_PENDING wait; the one on its way has left the count
    expect(k.state().pending + (k.state().sending ? 1 : 0)).toBe(DIAL_MAX_PENDING);
    expect(k.state().note?.text).toContain(`at most ${DIAL_MAX_PENDING} steps wait`);
    k.releaseAll(null);
    expect(k.state().pending).toBe(0);
  });

  it("refused keys are never sent, down or up", async () => {
    const { c, s } = conn();
    const k = new PanelKeys(c);
    k.keyDown(KEYS.RECSET!);
    k.keyUp(KEYS.RECSET!);
    k.keyDown(KEYS.RECSET!, { latch: true });
    await idle(k);
    expect(s.fnCalls).toEqual([]);
    expect(s.transcript.length).toBe(0);
  });

  it("the port going: nothing more is sent, and the page says the unit may still hold the key", async () => {
    const { c, s, ctl } = conn();
    const k = new PanelKeys(c);
    k.keyDown(KEYS.MUTE!, { latch: true });
    await idle(k);
    expect(k.state().latched.has(KEYS.MUTE!)).toBe(true);
    ctl.abort(new Error("unplugged"));
    expect(k.state().note?.text).toBe("The MIDI port went while MUTE was held: the unit may still hold it. Press MUTE on the unit to let go.");
    expect(k.state().held.size).toBe(0);
    const n = broadcasts(s).length;
    k.keyDown(KEYS.BASS!);
    k.turn(3);
    await idle(k);
    expect(broadcasts(s).length).toBe(n);
  });
});

describe("letting go on every way out (review)", () => {
  function conn(): { c: Connection; s: SimSR18; ctl: AbortController } {
    const s = new SimSR18({ os: "V2.07", strict: false, realtime: true, record: true });
    const ctl = new AbortController();
    const c: Connection = { kind: "demo", port: s, unit: new SR18(s), sim: s, signal: ctl.signal, end: () => undefined };
    return { c, s, ctl };
  }
  const idle = async (k: PanelKeys) => {
    for (let i = 0; i < 300 && (k.state().sending || k.state().pending); i++) await sleep(20);
    await sleep(30);
  };
  /** Slow the unit's answers, so a key is still on its way when the page lets go. */
  function slowly(s: SimSR18, ms: number) {
    const send = s.send.bind(s);
    s.send = (m) => setTimeout(() => send(m), ms);
  }

  for (const [name, letGo] of [
    ["Release all", (k: PanelKeys) => k.releaseAll(null)],
    ["leaving the view", (k: PanelKeys) => k.dispose()],
    ["another holder taking the unit", (k: PanelKeys) => k.lockLost("Another step or tab took the unit")],
  ] as const) {
    it(`${name} while MUTE's down is still on its way: its up follows it`, async () => {
      const { c, s } = conn();
      const k = new PanelKeys(c);
      await new Panel(c.unit).load(); // the writer in place, so the down is quick to start
      slowly(s, 15);
      k.keyDown(KEYS.MUTE!, { latch: true });
      expect(k.state().sending).toBe("MUTE");
      letGo(k);
      await idle(k);
      expect(broadcasts(s)).toEqual([
        ["down", KEYS.MUTE],
        ["up", KEYS.MUTE],
      ]);
      expect(k.state().held.size + k.state().latched.size).toBe(0);
    });
  }

  it("the tab closing while MUTE's down is on its way: the up goes at once, and MUTE isn't taken as held after", async () => {
    const { c, s } = conn();
    const k = new PanelKeys(c);
    k.keyDown(KEYS.MUTE!, { latch: true });
    await idle(k);
    slowly(s, 15);
    k.keyUp(KEYS.MUTE!); // ignored: latched
    k.keyDown(KEYS.MUTE!); // pressed again: lets go ...
    k.keyDown(KEYS.MUTE!, { latch: true }); // ... and held again, on its way behind
    const sent: number[][] = [];
    const send = s.send;
    s.send = (m) => {
      sent.push(Array.from(m));
      send(m);
    };
    window.dispatchEvent(new Event("pagehide"));
    // the two frames of a key-up went out during the event
    expect(sent.length).toBeGreaterThanOrEqual(2);
    await idle(k);
    await sleep(100);
    expect(k.state().held.size + k.state().latched.size).toBe(0);
    expect(broadcasts(s).at(-1)).toEqual(["up", KEYS.MUTE]);
  });

  it("the tab closing while another tab holds the unit: nothing sent out of turn, and the browser asks first", async () => {
    const { c, s } = conn();
    const k = new PanelKeys(c);
    k.keyDown(KEYS.MUTE!, { latch: true });
    await idle(k);
    k.setHeldElsewhere(true);
    const n = s.transcript.length;
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(s.transcript.length).toBe(n);
    expect(k.state().note?.text).toContain("MUTE couldn't be let go as the tab closed");
  });

  it("the key-up sent at once is the same two frames as keyUp's", async () => {
    const a = conn();
    const b = conn();
    const pa = new Panel(a.c.unit);
    const pb = new Panel(b.c.unit);
    await pa.load();
    await pb.load();
    const na = a.s.transcript.length;
    const nb = b.s.transcript.length;
    await pa.keyUp(KEYS.MUTE!);
    expect(pb.keyUpAtOnce(KEYS.MUTE!)).toBe(true);
    await sleep(50);
    const outs = (s: SimSR18, from: number) => s.transcript.slice(from).filter(([d]) => d === "in").map(([, m]) => [...m]);
    expect(outs(b.s, nb)).toEqual(outs(a.s, na));
    expect(() => pb.keyUpAtOnce(KEYS.RECSET!)).toThrow(/refused/);
  });

  it("the port going with MUTE held: the Remote panel says so with no port, and the next connection starts with it", async () => {
    const { c, ctl } = conn();
    const k = new PanelKeys(c);
    k.keyDown(KEYS.MUTE!, { latch: true });
    await idle(k);
    ctl.abort(new Error("unplugged"));
    const { heldWhenPortWent } = await import("../src/ui/panelKeys");
    expect(heldWhenPortWent()).toContain("the unit may still hold it");
    const next = new PanelKeys(conn().c);
    expect(next.state().note?.text).toContain("The MIDI port went while MUTE was held");
    expect(heldWhenPortWent()).toBeNull();
  });

  it("a turn back past zero while a step is on its way: the steps sent add up to the turns", async () => {
    const { c, s } = conn();
    const k = new PanelKeys(c);
    await new Panel(c.unit).load();
    slowly(s, 10);
    k.turn(5);
    k.turn(-7);
    await idle(k);
    const downs = broadcasts(s).filter(([w]) => w === "down").map(([, x]) => x);
    const net = downs.filter((x) => x === KEYS.INC).length - downs.filter((x) => x === KEYS.DEC).length;
    expect(net).toBe(-2);
  });
});
