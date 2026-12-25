// @vitest-environment happy-dom
/**
 * M7b: each layer's MIDI channel on the Panel. The driver's channel and setChannel (jtx-remote's channel /
 * set_channel: one byte per layer, 0 OMNI to 16, the same poke as a plain one there); the Panel reads them once the
 * unit has answered, writes only when the owner picks a value, reads back and shows what the unit reports, never
 * saves the setup, keeps one data poke free for a later job, and does nothing while a job runs or before the unit
 * has answered. Tried on a unit, 25 Dec 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { SR18, SAVE_SETUP, TransportRefused, channelAddr, CHANNEL_MAX } from "../src/core/monitor";
import { SimSR18 } from "../src/sim/sim";
import { demoConnection, resetDemos, type Connection } from "../src/ui/connection";
import { RemotePanelView } from "../src/ui/RemotePanelView";
import { CHANGES_IN_A_ROW, LayerChannels, forgetChannelChanges } from "../src/ui/LayerChannels";
import { claim, isTested } from "../src/tested";
import { MemoryStores } from "../src/rom/dumpstore";
import { resetDemoSounds } from "../src/ui/DemoPadSound";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the driver's channel helpers (jtx-remote SR18.channel / set_channel)", () => {
  it("reads each layer's byte: the factory channels are DRUMS 10, PERC 10, BASS 1", async () => {
    const sim = new SimSR18();
    const d = new SR18(sim);
    expect([await d.channel("drums"), await d.channel("perc"), await d.channel("bass")]).toEqual([10, 10, 1]);
  });

  it("setChannel sends the same bytes as a plain poke of the channel byte, and nothing else", async () => {
    const a = new SimSR18({ record: true });
    await new SR18(a).setChannel("perc", 9);
    const b = new SimSR18({ record: true });
    await new SR18(b).poke(channelAddr("perc"), [9]);
    expect(a.transcript).toEqual(b.transcript);
    expect(a.ram[channelAddr("perc")]).toBe(9);
    expect(a.ram[channelAddr("drums")]).toBe(10);
    expect(a.calls.get(SAVE_SETUP)).toBeUndefined();
    expect(a.fnCalls).toEqual([]);
    // OMNI and 16 are the ends of the range
    await new SR18(a).setChannel("bass", 0);
    await new SR18(a).setChannel("drums", CHANNEL_MAX);
    expect([a.ram[channelAddr("bass")], a.ram[channelAddr("drums")]]).toEqual([0, 16]);
  });

  it("refuses a value outside 0-16, or a layer it doesn't have, before a byte is sent", async () => {
    const sim = new SimSR18({ record: true });
    const d = new SR18(sim);
    for (const ch of [-1, 17, 1.5, Number.NaN]) await expect(d.setChannel("drums", ch)).rejects.toBeInstanceOf(TransportRefused);
    await expect(d.setChannel("accomp" as never, 3)).rejects.toThrow(/layer is one of drums, perc, bass/);
    expect(sim.transcript).toEqual([]);
  });

  it("is not saved: a power cycle brings back the saved channel (the sim, as jtx-remote's)", async () => {
    const sim = new SimSR18();
    await new SR18(sim).setChannel("perc", 9);
    sim.powerCycle();
    expect(sim.ram[channelAddr("perc")]).toBe(10);
  });
});

describe("on the Panel", () => {
  let root: HTMLElement;
  beforeEach(() => {
    resetDemos();
    resetDemoSounds();
    forgetChannelChanges();
    root = document.createElement("div");
    document.body.append(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    resetDemos();
  });

  async function until(cond: () => boolean, ms = 8000) {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
      await sleep(10);
    }
  }
  const sel = (name: string) => root.querySelector(`select[aria-label='${name} MIDI channel']`) as HTMLSelectElement;
  const values = () => ["DRUMS", "PERC", "BASS"].map((n) => sel(n)?.value);
  const channelPokes = (s: SimSR18) => s.poked.filter(([a]) => a >= channelAddr("drums") && a <= channelAddr("bass"));
  function pick(name: string, v: string) {
    const s = sel(name);
    s.value = v;
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function panel(): Promise<{ conn: Connection; sim: SimSR18 }> {
    const conn = demoConnection("demo-v207");
    render(<RemotePanelView conn={conn} busy={false} status="" stores={new MemoryStores()} />, root);
    await until(() => values().join() === "10,10,1");
    return { conn, sim: conn.sim as SimSR18 };
  }

  it("reads the three layers from the unit under SYSTEM SETUP's words, tried on a unit, and writes nothing by itself", async () => {
    const { sim } = await panel();
    expect(root.querySelector(".layer-channels-slot .lc")).not.toBeNull();
    expect(root.querySelector(".lc")!.textContent).toContain("SYSTEM SETUP · MIDI CH");
    expect([...sel("PERC").options].map((o) => o.textContent)).toEqual(["OMNI", ...Array.from({ length: 16 }, (_, i) => String(i + 1))]);
    expect(claim("setup.layer-channel")).toBeDefined();
    expect(isTested("setup.layer-channel")).toBe(true);
    expect(isTested("setup.layer-channel-power-off")).toBe(true);
    expect(root.querySelector(".lc .tag")).toBeNull(); // both claims tried on a unit
    expect(root.querySelector(".lc-help")?.textContent).toContain("Tried on a unit: until the setup is saved on the unit");
    expect(root.querySelector(".lc")!.textContent).toContain("the page never saves the setup");
    await sleep(400);
    expect(channelPokes(sim)).toEqual([]);
  });

  it("a pick changes the unit at once, is read back and shown as the unit reports it; the setup is not saved", async () => {
    const { sim } = await panel();
    pick("PERC", "9");
    await until(() => root.textContent!.includes("The unit reports PERC on 9."));
    expect(sim.ram[channelAddr("perc")]).toBe(9);
    expect(values()).toEqual(["10", "9", "1"]);
    expect(channelPokes(sim)).toEqual([[channelAddr("perc"), 1]]);
    pick("BASS", "0");
    await until(() => root.textContent!.includes("The unit reports BASS on OMNI."));
    expect(sim.calls.get(SAVE_SETUP)).toBeUndefined();
  });

  it("shows what the unit reports when it isn't what was asked for", async () => {
    const { conn } = await panel();
    const real = conn.unit.channel.bind(conn.unit);
    conn.unit.channel = async (l) => (l === "drums" ? 3 : real(l));
    pick("DRUMS", "11");
    await until(() => root.textContent!.includes("Asked for 11; the unit reports DRUMS on 3."));
    expect(sel("DRUMS").value).toBe("3");
  });

  it(`makes at most ${CHANGES_IN_A_ROW} changes in a row, so a later job's first poke is still allowed`, async () => {
    const { conn, sim } = await panel();
    for (let i = 1; i <= CHANGES_IN_A_ROW; i++) {
      pick("DRUMS", String(i));
      await until(() => root.textContent!.includes(`The unit reports DRUMS on ${i}.`));
    }
    await until(() => sel("DRUMS").disabled);
    expect(root.textContent).toContain(`The page has made ${CHANGES_IN_A_ROW} changes in a row`);
    pick("PERC", "2");
    await sleep(100);
    expect(channelPokes(sim).length).toBe(CHANGES_IN_A_ROW);
    expect(sim.ram[channelAddr("perc")]).toBe(10);
    expect(conn.unit.pokesSinceCall).toBe(CHANGES_IN_A_ROW);
    expect(sim.violations).toEqual([]);
  });

  it("the limit holds across Change unit (a new connection to the same unit), until the owner says it was switched off and on", async () => {
    const { conn } = await panel();
    for (let i = 1; i <= CHANGES_IN_A_ROW; i++) {
      pick("DRUMS", String(i));
      await until(() => root.textContent!.includes(`The unit reports DRUMS on ${i}.`));
    }
    // a new SR18 object on the same port starts its own count at 0: the page's count must not
    conn.unit.pokesSinceCall = 0;
    render(null, root);
    render(<RemotePanelView conn={conn} busy={false} status="" stores={new MemoryStores()} />, root);
    await until(() => values().join() === `${CHANGES_IN_A_ROW},10,1`);
    await until(() => sel("DRUMS").disabled);
    expect(root.textContent).toContain(`The page has made ${CHANGES_IN_A_ROW} changes in a row`);
    ([...root.querySelectorAll("button")].find((b) => b.textContent!.includes("I've switched it off and on")) as HTMLButtonElement).click();
    await until(() => !sel("DRUMS").disabled);
  }, 20000);

  it("while a job runs: nothing read, nothing sent, the reason in words", async () => {
    const conn = demoConnection("demo-v207");
    const sim = conn.sim as SimSR18;
    let sent = 0;
    const off = sim.onSent(() => sent++);
    render(<LayerChannels conn={conn} busy={true} ready={true} />, root);
    await sleep(100);
    expect(sel("DRUMS").disabled).toBe(true);
    expect(root.textContent).toContain("Not now: another step of this page is using the unit.");
    pick("DRUMS", "4");
    await sleep(50);
    expect(sent).toBe(0);
    off();
    render(<LayerChannels conn={conn} busy={false} ready={true} />, root);
    await until(() => values().join() === "10,10,1"); // read once the job is done
  });

  it("before the unit has answered: nothing read", async () => {
    const conn = demoConnection("demo-v207");
    let peeks = 0;
    const peek = conn.unit.peek.bind(conn.unit);
    conn.unit.peek = (a, n) => {
      peeks++;
      return peek(a, n);
    };
    render(<LayerChannels conn={conn} busy={false} ready={false} />, root);
    await sleep(100);
    expect(peeks).toBe(0);
    expect(root.textContent).toContain("Not now: waiting for the first screen read.");
  });
});
