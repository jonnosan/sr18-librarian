/**
 * M7b: each layer's MIDI channel on the Panel. The driver's channel and setChannel (jtx-remote's channel /
 * set_channel: one byte per layer, 0 OMNI to 16, the same poke as a plain one there). How the page uses them: src/jobs/channels.ts, tests/jobs.test.ts. Tried on a unit, 25 Dec 2026.
 */
import { driver } from "./helpers";
import { describe, expect, it } from "vitest";
import { SR18, SAVE_SETUP, TransportRefused, channelAddr, CHANNEL_MAX } from "../src/core/monitor";
import { SimSR18 } from "../src/sim/sim";


describe("the driver's channel helpers (jtx-remote SR18.channel / set_channel)", () => {
  it("reads each layer's byte: the factory channels are DRUMS 10, PERC 10, BASS 1", async () => {
    const sim = new SimSR18();
    const d = driver(sim);
    expect([await d.channel("drums"), await d.channel("perc"), await d.channel("bass")]).toEqual([10, 10, 1]);
  });

  it("setChannel sends the same bytes as a plain poke of the channel byte, and nothing else", async () => {
    const a = new SimSR18({ record: true });
    await driver(a).setChannel("perc", 9);
    const b = new SimSR18({ record: true });
    await driver(b).poke(channelAddr("perc"), [9]);
    expect(a.transcript).toEqual(b.transcript);
    expect(a.ram[channelAddr("perc")]).toBe(9);
    expect(a.ram[channelAddr("drums")]).toBe(10);
    expect(a.calls.get(SAVE_SETUP)).toBeUndefined();
    expect(a.fnCalls).toEqual([]);
    // OMNI and 16 are the ends of the range
    await driver(a).setChannel("bass", 0);
    await driver(a).setChannel("drums", CHANNEL_MAX);
    expect([a.ram[channelAddr("bass")], a.ram[channelAddr("drums")]]).toEqual([0, 16]);
  });

  it("refuses a value outside 0-16, or a layer it doesn't have, before a byte is sent", async () => {
    const sim = new SimSR18({ record: true });
    const d = driver(sim);
    for (const ch of [-1, 17, 1.5, Number.NaN]) await expect(d.setChannel("drums", ch)).rejects.toBeInstanceOf(TransportRefused);
    await expect(d.setChannel("accomp" as never, 3)).rejects.toThrow(/layer is one of drums, perc, bass/);
    expect(sim.transcript).toEqual([]);
  });

  it("is not saved: a power cycle brings back the saved channel (the sim, as jtx-remote's)", async () => {
    const sim = new SimSR18();
    await driver(sim).setChannel("perc", 9);
    sim.powerCycle();
    expect(sim.ram[channelAddr("perc")]).toBe(10);
  });
});
