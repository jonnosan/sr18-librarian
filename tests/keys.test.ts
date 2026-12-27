/**
 * src/write/keys.ts (jtx-remote `sr18_keys`) against the TS sim: keys through the idle key bytes, the page's poke
 * guard (exactly the 8 idle bytes of the key block), every path putting the bytes back, the sim's key model and its
 * host rules. The frames themselves are checked against jtx-remote in panel.test.ts (vectors/panel.json).
 */
import { driver } from "./helpers";
import { describe, expect, it } from "vitest";
import { SR18, TransportRefused } from "../src/core/monitor";
import { SimRuleBroken, SimSR18 } from "../src/sim/sim";
import * as K from "../src/write/keys";
import { KEYS } from "../src/write/stub";

const BOOT = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0];

function unit(opts: ConstructorParameters<typeof SimSR18>[0] = {}) {
  const sim = new SimSR18({ record: true, ...opts });
  const d = driver(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200 });
  return { sim, d, vk: new K.VirtualKeys(d, K.simClock(sim.clock)) };
}
const idle = (sim: SimSR18) => [...sim.ram.slice(K.IDLE, K.IDLE + 8)];

describe("the key layer", () => {
  it("bits, codes and refusals", () => {
    expect(K.where(48)).toEqual([5, 7]);
    expect(K.where(43)).toEqual([5, 2]);
    expect(K.where(19)).toEqual([2, 2]);
    expect(K.heldKeys([0xff, 0xff, 0xff, 0xff, 0xff, 0x7b, 0, 0])).toEqual([43, 48]);
    for (const bad of [9, "RECSET", 0, 49, 50, 9 + 0x100, -247, 9.5, NaN, "9", "nokey", "__proto__"]) {
      expect(() => K.codeOf(bad as string | number), String(bad)).toThrow(K.KeyRefused);
    }
  });

  it("MUTE held: the real held bit; MUTE + DRUM toggles the drum mute; DRUM alone selects the layer", async () => {
    const { sim, vk } = unit();
    await vk.keyDown("MUTE");
    expect(idle(sim)[5]).toBe(0x7f);
    expect(sim.ram[K.BITMAP + 5]).toBe(0x80);
    await vk.keyUp("MUTE");
    await vk.chord(["MUTE", "DRUM"]);
    sim.settle();
    expect([...(await vk.mutes())]).toEqual([1, 0, 0]);
    await vk.press("PERC");
    sim.settle();
    expect([...(await vk.mutes())]).toEqual([1, 0, 0]);
    expect(sim.ram[0x0042ee90]).toBe(1);
    await vk.chord(["MUTE", "DRUM"]);
    sim.settle();
    expect([...(await vk.mutes())]).toEqual([0, 0, 0]);
    expect(idle(sim)).toEqual(BOOT);
    expect(sim.fnCalls).toEqual([]);
    expect(sim.violations).toEqual([]);
  });

  it("keys in one row share its byte; releaseAll puts every byte back", async () => {
    const { sim, vk } = unit();
    await vk.keyDown("MUTE");
    await vk.keyDown("TAP");
    expect(idle(sim)[5]).toBe(0x7f & 0xfd);
    await vk.keyDown("PLAY");
    expect(idle(sim)[2]).toBe(0xfb);
    await vk.releaseAll();
    sim.settle();
    expect(idle(sim)).toEqual(BOOT);
    expect(vk.held.size).toBe(0);
    expect(sim.violations).toEqual([]);
  });

  it("restores from the read, not from FF", async () => {
    const { sim, vk } = unit();
    sim.ram[K.IDLE + 6] = sim.ram[K.RAW + 6] = 0x02;
    await vk.chord(["MUTE", "DRUM"]);
    expect([...vk.idle!]).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 2, 0]);
    expect(idle(sim)).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 2, 0]);
  });

  it("a stuck key refuses; clearStuck puts the boot value back", async () => {
    const { sim, vk } = unit();
    sim.ram[K.IDLE + 5] = 0x7f;
    await expect(vk.press("DRUM")).rejects.toBeInstanceOf(K.StuckKey);
    expect(sim.poked).toEqual([]);
    expect(await vk.clearStuck()).toEqual([48]);
    expect(idle(sim)).toEqual(BOOT);
  });

  it("nothing stays flipped: a failing body, a lost poke reply, a lost bitmap peek", async () => {
    const { sim, d, vk } = unit({ strict: false });
    await expect(vk.holding(["MUTE", "TAP"], async () => Promise.reject(new Error("body")))).rejects.toThrow("body");
    expect(idle(sim)).toEqual(BOOT);
    const poke = d.poke.bind(d);
    let n = 0;
    d.poke = async (a, data) => {
      await poke(a, data);
      if (++n === 2) throw new Error("no poke reply"); // stored, but its reply lost
    };
    await expect(vk.chord(["MUTE", "DRUM"])).rejects.toThrow("no poke reply");
    d.poke = poke;
    const peek = d.peek.bind(d);
    d.peek = async (a, len) => {
      if (a === K.BITMAP + 5) throw new Error("no peek reply");
      return peek(a, len);
    };
    await expect(vk.chord(["MUTE", "DRUM"])).rejects.toThrow("no peek reply");
    d.peek = peek;
    sim.settle();
    expect(idle(sim)).toEqual(BOOT);
    expect(vk.held.size).toBe(0);
    expect(sim.violations).toEqual([]);
  });

  it("auto-repeat keys: refused held, one press at most 300 ms; TAP held + INC edits the tempo", async () => {
    const { sim, vk } = unit();
    await expect(vk.keyDown("INC")).rejects.toThrow("auto-repeats");
    await expect(vk.press("DEC", 0.5)).rejects.toThrow("would auto-repeat");
    await expect(vk.chord(["PAGE_RIGHT", "TAP"])).rejects.toThrow("auto-repeats");
    expect(sim.poked).toEqual([]);
    await vk.holding(["TAP"], async () => {
      await vk.press("INC");
      await vk.press("INC");
      await vk.press("DEC", K.REPEAT_SAFE);
    });
    sim.settle();
    expect(sim.tempo).toBe(121);
    const n = sim.keyEvents.length;
    await vk.press("INC", 0.65, true);
    sim.settle();
    expect(sim.keyEvents.slice(n).filter(([c, w]) => c === KEYS.INC && w === "down").length).toBe(4);
  });

  it("the sim holds the host to the rules", async () => {
    const { sim, d } = unit({ strict: true });
    const g = driver(sim, { now: () => sim.clock.t * 1000, guard: false, replyTimeoutMs: 200 });
    for (const a of [K.BITMAP + 5, K.REPORTED, K.RAW + 2, K.IDLE + 6]) await expect(g.poke(a, [0])).rejects.toBeInstanceOf(SimRuleBroken);
    sim.violations.length = 0;
    await d.poke(K.IDLE + 5, [0x7f]);
    await expect(d.poke(K.IDLE + 5, [0xff])).rejects.toThrow("after a key went down");
  });
});

describe("the key layer under lost replies (review)", () => {
  it("a lost flip reply and a failed restore: the key stays counted, press tries again, releaseAll after", async () => {
    const { sim, d, vk } = unit({ strict: false });
    const poke = d.poke.bind(d);
    let n = 0;
    d.poke = async (a, data) => {
      n++;
      if (n === 1) {
        await poke(a, data);
        throw new Error("no poke reply"); // stored, its reply lost
      }
      if (n <= 4) throw new Error("unit silent"); // the restore, then press's two: not stored
      return poke(a, data);
    };
    await expect(vk.press("MUTE")).rejects.toThrow();
    expect(idle(sim)[5]).toBe(0x7f);
    expect(vk.held.has(KEYS.MUTE!)).toBe(true);
    await vk.releaseAll();
    sim.settle();
    expect(idle(sim)).toEqual(BOOT);
    expect(vk.held.size).toBe(0);
  });

  it("an auto-repeat key: no held-bitmap read while it is down, and its pokes use the short reply timeout", async () => {
    const { sim, d, vk } = unit();
    const seen: (number | string)[] = [];
    const peek = d.peek.bind(d);
    const poke = d.poke.bind(d);
    d.peek = async (a, len) => {
      if (a >= K.BITMAP && a < K.BITMAP + 8) seen.push(`bitmap ${a - K.BITMAP}`);
      return peek(a, len);
    };
    d.poke = async (a, data) => {
      seen.push(d.replyTimeoutMs);
      return poke(a, data);
    };
    await vk.holding(["TAP"], () => vk.press("INC"));
    sim.settle();
    expect(sim.tempo).toBe(121);
    expect(seen).toEqual([200, "bitmap 5", K.QUICK_REPLY * 1000, K.QUICK_REPLY * 1000, 200]);
    expect(d.replyTimeoutMs).toBe(200);
    expect(idle(sim)).toEqual(BOOT);
  });
});

describe("the page's poke guard for keys", () => {
  it("exactly the 8 idle bytes, and they don't count towards the 6-poke rule", async () => {
    const { sim, d } = unit({ strict: false });
    for (const a of [K.IDLE - 1, K.IDLE + 8, K.BITMAP, K.REPORTED, K.REPORTED + 4, K.MUTES, 0x0042ef54]) {
      await expect(d.poke(a, [0xff]), a.toString(16)).rejects.toBeInstanceOf(TransportRefused);
    }
    await expect(d.poke(K.IDLE + 4, [0xff, 0xff, 0xff, 0xff, 0xff])).rejects.toBeInstanceOf(TransportRefused); // runs past
    for (let i = 0; i < 20; i++) await d.poke(K.IDLE + (i % 6), [0xff]);
    expect(d.pokesSinceCall).toBe(0);
    expect(sim.transcript.filter(([w]) => w === "in").length).toBe(20); // 20 pokes, no call between
  });

  it("pokesAtOnce: only the idle bytes, sent without waiting", () => {
    const { sim, d } = unit();
    expect(() => d.pokesAtOnce([[K.BITMAP, 0x80]])).toThrow(TransportRefused);
    expect(d.pokesAtOnce([])).toBe(false);
    expect(d.pokesAtOnce([[K.IDLE + 5, 0xff]])).toBe(true);
    expect(sim.transcript.filter(([w]) => w === "in").length).toBe(1);
  });
});
