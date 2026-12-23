/**
 * vectors/display.json: jtx-remote `sr18_display` (the screen's fields, indicators and the panel lights). The decode
 * of every made-up case, the constants, and `readDisplay` against the TS sim must give the same frames and result.
 * Also the Demo unit's own model of them (mute flashing, pattern play, REC, PLAY).
 */
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import * as D from "../src/write/display";
import { readPanel } from "../src/write/panel";
import { KEYS } from "../src/write/stub";
import { simClock } from "../src/write/keys";
import { Panel } from "../src/write/panel";
import { vector } from "./helpers";
import { unit } from "./writer-helpers";

const v = vector("display.json");

describe("the screen's indicators and the lights match jtx-remote (vectors/display.json)", () => {
  it("the constants", () => {
    const c = v.constants;
    expect({ MODEL: D.MODEL, GLASS: D.GLASS, WORDS: D.WORDS, BLINK: D.BLINK, LEDS: D.LEDS, LED_COUNT: D.LED_COUNT }).toEqual({
      MODEL: c.MODEL, GLASS: c.GLASS, WORDS: c.WORDS, BLINK: c.BLINK, LEDS: c.LEDS, LED_COUNT: c.LED_COUNT,
    });
    expect(D.READS.map((r) => [...r])).toEqual(c.READS);
    expect(Object.fromEntries(Object.entries(D.WORD0))).toEqual(c.WORD0);
    expect(Object.fromEntries(Object.entries(D.QUANTIZE))).toEqual(c.QUANTIZE);
    expect(Object.fromEntries(Object.entries(D.SWING))).toEqual(c.SWING);
    expect(Object.fromEntries(Object.entries(D.LED_NAMES))).toEqual(c.LED_NAMES);
    expect([...D.PAD_LEDS]).toEqual(c.PAD_LEDS);
  });

  it(`every decode case (${v.cases.length})`, () => {
    for (const k of v.cases) expect(D.decodeDisplay(fromHex(k.a), fromHex(k.b), fromHex(k.c)), k.a).toEqual(k.out);
  });

  it("refuses the wrong lengths", () => {
    expect(() => D.decodeDisplay(new Uint8Array(31), new Uint8Array(4), new Uint8Array(25))).toThrow();
  });

  it("readDisplay and Panel.display against the sim: the same three peeks and result", async () => {
    const { sim, d } = unit(null, {}, 1000);
    sim.writeRam(D.WORDS, fromHex(v.run.ram.words));
    sim.writeRam(D.BLINK, fromHex(v.run.ram.blink));
    sim.writeRam(D.LEDS, fromHex(v.run.ram.leds));
    const at = sim.transcript.length;
    expect(await D.readDisplay(d)).toEqual(v.run.out);
    expect(sim.transcript.slice(at).map(([w, m]) => [w, toHex(m)])).toEqual(v.run.frames);
    expect(await new Panel(d, simClock(sim.clock)).display()).toEqual(v.run.out);
  });
});

describe("the Demo unit's screen indicators and lights (a model)", () => {
  it("stopped on a pattern: PATTERN, TEMPO, the number and tempo fields, the A and pad light states on (nothing lit on an SR-18)", async () => {
    const { d } = unit(null, {}, 1000);
    const s = await D.readDisplay(d);
    expect(s.field0.trimEnd()).toBe("Rock 1");
    expect(s.field2).toBe("00");
    expect(s.field3).toBe("120");
    expect(D.shownTempo(s)).toBe(120);
    expect(s.indicators).toMatchObject({ PATTERN: "on", TEMPO: "on", DRUMS: "on", A: "on" });
    expect(s.quantize).toBe("1/16");
    expect(s.swing).toBe("OFF");
    expect(s.leds).toMatchObject({ PLAY: "off", MUTE: "off", REC: "off", A: "on" });
    expect(s.pads).toEqual(Array(12).fill("on"));
  });

  it("MUTE held + DRUM: DRUMS flashes and the MUTE light blinks; again: both stop", async () => {
    const { sim, d } = unit(null, {}, 1000);
    sim.finger("MUTE");
    sim.settle(0.05);
    sim.finger("DRUM");
    sim.settle(0.05);
    sim.finger("DRUM", false);
    sim.settle(0.05);
    let s = await D.readDisplay(d);
    expect(s.indicators.DRUMS).toBe("blink");
    expect(s.leds.MUTE).toBe("blink");
    sim.finger("DRUM");
    sim.settle(0.05);
    sim.finger("DRUM", false);
    sim.finger("MUTE", false);
    sim.settle(0.05);
    s = await D.readDisplay(d);
    expect(s.indicators.DRUMS).toBe("on");
    expect(s.leds.MUTE).toBe("off");
  });

  it("PLAY: the PLAY light on, the pads dark; PTN PLAY: its indicator, quantize and swing hidden", async () => {
    const { sim, d } = unit(null, {}, 1000);
    sim.setRunning(true);
    let s = await D.readDisplay(d);
    expect(s.leds.PLAY).toBe("on");
    expect(s.pads).toEqual(Array(12).fill("off"));
    sim.setRunning(false);
    sim.key(KEYS.PATPLAY as number, true);
    s = await D.readDisplay(d);
    expect(s.indicators.PTN_PLAY).toBe("on");
    expect(s.quantize).toBeNull();
    expect(s.swing).toBeNull();
  });

  it("REC armed: the REC light blinks; recording (REC armed and playing): lit", async () => {
    const { sim, d } = unit(null, {}, 1000);
    sim.recReady = true;
    sim.setRunning(false);
    expect((await D.readDisplay(d)).leds.REC).toBe("blink");
    sim.setRunning(true);
    expect((await D.readDisplay(d)).leds.REC).toBe("on");
  });

  it("readPanel: the glass text, the indicators and lights, and the run flag, in four peeks", async () => {
    const { sim, d } = unit(null, {}, 1000);
    const at = sim.transcript.length;
    const r = await readPanel(d);
    expect(sim.transcript.slice(at).filter(([w]) => w === "in").length).toBe(4);
    expect(r.screen.slice(0, 8)).toBe("Rock 1  ");
    expect(r.running).toBe(false);
    expect(r.display?.indicators.PATTERN).toBe("on");
  });
});
