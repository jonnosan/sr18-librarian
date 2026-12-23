// @vitest-environment happy-dom
/**
 * The MIDI port choice with a fake Web MIDI (MIDIAccess, its ports and their statechange events), each fake device a
 * simulated SR-18 behind its own in and out port. No real port is opened.
 *
 * - nothing is chosen for the user: not at the first permission, and not when the chosen port goes;
 * - a chosen port that vanishes shows "unplugged", ends the connection (polling and any job stop, nothing more is
 *   sent) and the page never moves to another port by itself;
 * - when it comes back (the same id, else exactly the same name) the page reconnects to it and checks the unit by
 *   itself, sending nothing but pings until the unit answers as V2.07.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { resetDemos } from "../src/ui/connection";
import { MemoryStores } from "../src/rom/dumpstore";
import { PING, parse } from "../src/core/wire";
import { SimSR18 } from "../src/sim/sim";
import { choosePorts, openTab, tab } from "./helpers";

let root: HTMLElement;

afterEach(() => {
  render(null, root);
  root.remove();
  delete (navigator as any).requestMIDIAccess;
  resetDemos();
});

async function until(cond: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function button(text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}
const header = () => root.querySelector("header .status")!.textContent;
const select = (side: "in" | "out") => root.querySelector(`select[aria-label='MIDI ${side}']`) as HTMLSelectElement;

/** One fake interface's pair of ports with an SR-18 behind them. */
interface Device {
  name: string;
  inId: string;
  outId: string;
  sim: SimSR18;
}

class FakeMidi {
  readonly inputs = new Map<string, any>();
  readonly outputs = new Map<string, any>();
  onstatechange: ((e: unknown) => void) | null = null;
  /** Every message the page sent, with the output id it went to. */
  readonly sent: { to: string; op: number | null }[] = [];

  plug(d: Device, how: { state?: boolean } = {}) {
    const listeners = new Set<(e: { data: Uint8Array }) => void>();
    const input = {
      id: d.inId,
      name: d.name,
      state: "connected",
      open: async () => undefined,
      addEventListener: (_t: string, fn: any) => listeners.add(fn),
      removeEventListener: (_t: string, fn: any) => listeners.delete(fn),
    };
    const output = {
      id: d.outId,
      name: d.name,
      state: "connected",
      open: async () => undefined,
      send: (data: number[]) => {
        if (output.state !== "connected") throw new DOMException("disconnected", "InvalidStateError");
        this.sent.push({ to: d.outId, op: parse(data)?.op ?? null });
        d.sim.send(Uint8Array.from(data));
      },
    };
    d.sim.listen((m) => input.state === "connected" && listeners.forEach((fn) => fn({ data: m })));
    if (how.state && this.inputs.has(d.inId)) {
      this.inputs.get(d.inId).state = "connected";
      this.outputs.get(d.outId).state = "connected";
    } else {
      this.inputs.set(d.inId, input);
      this.outputs.set(d.outId, output);
    }
    this.onstatechange?.({ port: input });
  }

  /** Unplug: removed from the maps, or (`keep`) left there as "disconnected", as Chrome does. */
  unplug(d: Device, keep = false) {
    const i = this.inputs.get(d.inId);
    const o = this.outputs.get(d.outId);
    if (keep) {
      i.state = "disconnected";
      o.state = "disconnected";
    } else {
      i.state = o.state = "disconnected";
      this.inputs.delete(d.inId);
      this.outputs.delete(d.outId);
    }
    this.onstatechange?.({ port: i });
  }

  sentTo(id: string) {
    return this.sent.filter((s) => s.to === id);
  }
}

function device(name: string, n: number, os: "V2.07" | "1.02" = "V2.07"): Device {
  return { name, inId: `in${n}`, outId: `out${n}`, sim: new SimSR18({ os, strict: false }) };
}

async function start(midi: FakeMidi) {
  (navigator as any).requestMIDIAccess = async () => midi;
  root = document.createElement("div");
  document.body.append(root);
  // opened on a tab (a reload on #panel): the status line offers MIDI access and the port choices, as Connect does
  location.hash = "panel";
  render(<App stores={new MemoryStores()} />, root);
  await until(() => root.textContent!.includes("Allow MIDI access"));
  button("Allow MIDI access").click();
  await until(() => !!select("in"));
}

describe("choosing the MIDI port", () => {
  it("no port is picked for the user at the first permission, and nothing is sent", async () => {
    const midi = new FakeMidi();
    midi.plug(device("Interface A", 1));
    midi.plug(device("Interface B", 2));
    await start(midi);
    expect(select("in").value).toBe("");
    expect(select("out").value).toBe("");
    expect(select("in").textContent).toContain("choose…");
    expect(header()).toBe("no unit chosen");
    await pause(100);
    expect(midi.sent).toEqual([]);
    await choosePorts(root, "in2", "out2");
    await until(() => header() === "not checked");
    expect(midi.sent).toEqual([]); // choosing a port sends nothing by itself
  });

  it("a real unit gets nothing but a ping until it answers as V2.07", async () => {
    const midi = new FakeMidi();
    const a = device("Interface A", 1, "1.02"); // a stock unit: silent
    midi.plug(a);
    await start(midi);
    await choosePorts(root, "in1", "out1");
    await until(() => header() === "not checked");
    await openTab(root, "Panel");
    await until(() => root.textContent!.includes("The screen is read once the unit has answered as V2.07"));
    await pause(700);
    expect(midi.sent).toEqual([]); // the panel polls nothing before a ping has answered
    await openTab(root, "Backup & restore");
    await until(() => root.textContent!.includes("Start the backup"));
    button("Start the backup").click();
    await until(() => root.textContent!.includes("does not answer as V2.07"));
    expect(midi.sent.every((s) => s.op === PING)).toBe(true);
  }, 20000);

  it("the chosen port unplugged: said so, polling stops, nothing else is chosen; back on the same id it reconnects and pings first", async () => {
    const midi = new FakeMidi();
    const a = device("Interface A", 1);
    const b = device("Interface B", 2);
    midi.plug(a);
    midi.plug(b);
    await start(midi);
    await choosePorts(root, "in2", "out2");
    await until(() => header() === "not checked");
    button("Check unit").click();
    await until(() => header() === "SR-18 on V2.07 ✓");
    await openTab(root, "Panel");
    await until(() => root.textContent!.includes("connected · screen live"));
    const polled = midi.sentTo("out2").length;
    await until(() => midi.sentTo("out2").length > polled); // it polls

    midi.unplug(b);
    await until(() => header() === "MIDI port unplugged");
    expect(root.textContent).toContain("The MIDI port is unplugged (in: Interface B, out: Interface B)");
    expect(select("in").value).toBe("in2"); // still the chosen one, shown as unplugged
    expect(select("out").value).toBe("out2");
    expect(select("in").textContent).toContain("Interface B (unplugged)");
    const atUnplug = midi.sent.length;
    await pause(800);
    expect(midi.sent.length).toBe(atUnplug); // nothing more, to any port
    expect(midi.sentTo("out1")).toEqual([]); // never the other interface

    midi.plug(b);
    await until(() => header() === "SR-18 on V2.07 ✓"); // checked again by itself
    expect(midi.sent[atUnplug]).toEqual({ to: "out2", op: PING }); // a ping first, and it answered
    await until(() => root.textContent!.includes("connected · screen live")); // the panel reads again
    expect(midi.sentTo("out1")).toEqual([]);
  }, 30000);

  it("back with a new id but exactly the same name: the same port again; a different name: still unplugged", async () => {
    const midi = new FakeMidi();
    const a = device("Interface A", 1);
    const b = device("Interface B", 2);
    midi.plug(a);
    midi.plug(b);
    await start(midi);
    await choosePorts(root, "in2", "out2");
    await until(() => header() === "not checked");
    midi.unplug(b, true); // Chrome's way: still listed, "disconnected"
    await until(() => header() === "MIDI port unplugged");

    const other = { ...device("Interface C", 3), sim: b.sim };
    midi.plug(other); // something else arrives: not taken
    await pause(200);
    expect(header()).toBe("MIDI port unplugged");
    expect(select("in").value).toBe("in2");

    const back = { ...device("Interface B", 4), sim: b.sim }; // the same device, new ids
    midi.plug(back);
    await until(() => header() === "SR-18 on V2.07 ✓");
    expect(select("in").value).toBe("in4");
    expect(select("out").value).toBe("out4");
    expect(midi.sentTo("out4")[0]?.op).toBe(PING);
    expect(midi.sentTo("out1")).toEqual([]);
    expect(midi.sentTo("out3")).toEqual([]);
  }, 30000);

  it("two interfaces with the same name: when the chosen one goes, the other is never taken for it", async () => {
    const midi = new FakeMidi();
    const a = device("USB MIDI", 1);
    const b = device("USB MIDI", 2);
    midi.plug(a);
    midi.plug(b);
    await start(midi);
    await choosePorts(root, "in2", "out2");
    await until(() => header() === "not checked");
    midi.unplug(b); // the chosen one goes; its twin "in1"/"out1" is still there
    await until(() => header() === "MIDI port unplugged");
    await pause(200);
    expect(select("in").value).toBe("in2");
    expect(select("out").value).toBe("out2");
    expect(midi.sentTo("out1")).toEqual([]);
    const back = { ...device("USB MIDI", 5), sim: b.sim }; // the chosen one back with new ids: the one new port of that name
    midi.plug(back);
    await until(() => header() === "SR-18 on V2.07 ✓");
    expect(select("in").value).toBe("in5");
    expect(midi.sentTo("out1")).toEqual([]);
  }, 30000);

  it("a stock unit coming back gets pings only, and the job that was running stopped", async () => {
    const midi = new FakeMidi();
    const b = device("Interface B", 2);
    midi.plug(b);
    await start(midi);
    await choosePorts(root, "in2", "out2");
    await until(() => header() === "not checked");
    button("Check unit").click();
    await until(() => header() === "SR-18 on V2.07 ✓");
    await openTab(root, "Backup & restore");
    await until(() => root.textContent!.includes("Start the backup"));
    button("Start the backup").click();
    await until(() => midi.sentTo("out2").length > 200); // reading
    midi.unplug(b);
    await until(() => header() === "MIDI port unplugged");
    await until(() => !root.textContent!.includes("A ROM backup is running") && !!tab(root, "Backup & restore"));
    const atUnplug = midi.sent.length;
    await pause(500);
    expect(midi.sent.length).toBe(atUnplug);

    // it comes back as a stock unit (say it was flashed elsewhere): the page's own check sends pings and nothing else
    const stock = { ...b, sim: new SimSR18({ os: "1.02", strict: false }) };
    midi.plug(stock);
    await until(() => header() === "no answer (stock firmware, or the cable)", 10000);
    await pause(700);
    const since = midi.sent.slice(atUnplug);
    expect(since.length).toBeGreaterThan(0);
    expect(since.every((s) => s.op === PING)).toBe(true);
    expect(root.textContent).not.toContain("A ROM backup is running");
  }, 40000);
});
