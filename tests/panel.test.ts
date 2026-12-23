/**
 * vectors/panel.json: jtx-remote's Panel against its simulator (the screen and run flag read, keys by name and code
 * through the idle key bytes, a held key with another pressed, a chord, the refused RECORD SETUP and auto-repeat
 * hold, a stuck key refused and cleared), and the key table. The TS Panel against the TS sim must give the same
 * frames, results, errors, clock and key events; also the page's helpers (readPanel, ensure, refuseIfPlaying).
 */
import { describe, expect, it } from "vitest";
import { toHex } from "../src/core/wire";
import * as W from "../src/write/stub";
import { PLAYING, Panel, UnitPlaying, checkedReader, keyCode, readPanel, refuseIfPlaying, screenText, whileStopped } from "../src/write/panel";
import * as M from "../src/sim/sim";
import { PLAYING_TEXT } from "../src/sim/sim";
import * as K from "../src/write/keys";
import { vector } from "./helpers";
import { unit } from "./writer-helpers";

const v = vector("panel.json");

describe("the remote panel matches jtx-remote (vectors/panel.json)", () => {
  it("the key table, the tested and refused codes, the sim's playing screen, the key layer's constants", () => {
    expect({ ...W.KEYS }).toEqual(v.keys);
    // the page's tested keys (src/tested.ts) are jtx-remote's, plus the two tried through the idle key bytes
    // every key jtx-remote has seen work is tried here too (the page has since tried every key but 9 on a unit)
    for (const c of [...v.tested, ...v.virtual_tested]) expect(W.TESTED_KEYS.has(c)).toBe(true);
    expect([...W.REFUSED_KEYS]).toEqual(v.refused);
    expect([...K.VIRTUAL_TESTED].sort((a, b) => a - b)).toEqual(v.virtual_tested);
    expect([...K.AUTO_REPEAT].sort((a, b) => a - b)).toEqual(v.auto_repeat);
    expect(PLAYING_TEXT).toBe(v.playing_text);
    expect(W.KEY_NAMES.get(19)).toBe("PLAY");
    expect(W.KEY_NAMES.get(20)).toBe("STOP");
    expect(Object.keys(W.KEYS).length).toBe(48);
    const c = v.constants;
    expect({
      RAW: K.RAW, IDLE: K.IDLE, BITMAP: K.BITMAP, REPORTED: K.REPORTED, MUTES: K.MUTES, ROWS: K.ROWS, IDLE_KEYS: K.IDLE_KEYS,
      FLIP_WAIT: K.FLIP_WAIT, RELEASE_WAIT: K.RELEASE_WAIT, PRESS_HOLD: K.PRESS_HOLD, REPEAT_SAFE: K.REPEAT_SAFE,
      REPEATS_AFTER: K.REPEATS_AFTER, FOOTSWITCH_AT_BOOT: M.FOOTSWITCH_AT_BOOT, ACCEPT_LONE: M.ACCEPT_LONE,
      ACCEPT_MULTI: M.ACCEPT_MULTI, RELEASE_HOLD: M.RELEASE_HOLD, REPEAT_FIRST: M.REPEAT_FIRST, REPEAT_EVERY: M.REPEAT_EVERY,
      MIN_AFTER_DOWN: M.MIN_AFTER_DOWN, MIN_AFTER_UP: M.MIN_AFTER_UP,
    }).toEqual(c);
  });

  it("every step: the same frames, result or error, run flag, clock and key events", async () => {
    const { sim, d } = unit(null, { screen: "PUMP00" }, 1000);
    let p = new Panel(d, K.simClock(sim.clock));
    for (const st of v.steps) {
      const at = sim.transcript.length;
      const a = st.args;
      let result: unknown = null;
      let error: string | null = null;
      let message: string | null = null;
      try {
        switch (st.op) {
          case "panel":
            p = new Panel(d, K.simClock(sim.clock)); // no writer: keys need none
            break;
          case "screen":
            result = await p.screen();
            break;
          case "running":
            result = await p.running();
            break;
          case "press":
            await p.press(a[0]);
            break;
          case "key_down":
            await p.keyDown(a[0]);
            break;
          case "key_up":
            await p.keyUp(a[0]);
            break;
          case "chord":
            await p.chord(a);
            break;
          case "settle":
            sim.settle(a[0]);
            break;
          case "stuck":
            sim.ram[K.IDLE + 5] = 0x7f;
            break;
          case "clear_stuck":
            result = await p.keys.clearStuck();
            break;
          case "peek":
            result = toHex(await d.peek(a[0], a[1]));
            break;
          default:
            throw new Error(st.op);
        }
      } catch (e) {
        if (!(e instanceof W.WriteError || e instanceof K.StuckKey)) throw e;
        error = e.name;
        message = e.message;
      }
      const label = `${st.op} ${JSON.stringify(a)}`;
      if (st.error) {
        expect(error, label).toBe(st.error);
        expect(message, label).toBe(st.message);
      } else {
        expect(error, label).toBeNull();
        expect(result, label).toEqual(st.result ?? null);
      }
      expect(sim.transcript.slice(at).map(([w, m]) => [w, toHex(m)]), label).toEqual(st.frames);
      expect(sim.running(), label).toBe(st.running);
      expect(sim.clock.t, label).toBeCloseTo(st.t, 9);
      expect(sim.keyEvents, label).toEqual(st.key_events);
    }
    expect(sim.fnCalls).toEqual(v.fn_calls);
    expect(sim.violations.length).toBe(v.violations);
    expect(sim.tempo).toBe(v.tempo);
  });
});

describe("the page's panel helpers", () => {
  it("screenText keeps printable ASCII and blanks the rest; keyCode takes names in any case", () => {
    expect(screenText([0x41, 0x00, 0x7f, 0x42, 0xe9, 0x20])).toBe("A  B  ");
    expect(keyCode("pad1")).toBe(35);
    expect(keyCode(20)).toBe(20);
    expect(() => keyCode("COUNT")).toThrow("no key 'COUNT'");
  });

  it("RECORD SETUP and any code that is not a panel key are refused before anything is sent", async () => {
    for (const bad of [0, 49, 50, 9 + 0x100, 9 + 0x10000, -247, 2 ** 32 + 9, 9.5, NaN, Infinity]) {
      expect(() => keyCode(bad), String(bad)).toThrow(W.WriteError);
    }
    for (const bad of ["__proto__", "constructor", "toString", "hasOwnProperty", "9", ""]) {
      expect(() => keyCode(bad), bad).toThrow("no key");
    }
    const { sim, d } = unit(null, {}, 1000);
    const p = new Panel(d);
    for (const bad of [9, "RECSET", "recset", 9 + 0x100, -247, 49]) {
      await expect(p.press(bad as string | number), String(bad)).rejects.toThrow(W.WriteError);
    }
    await expect(p.press(9)).rejects.toThrow("frozen");
    for (const bad of [9, "RECSET", 49, 0, "nokey"]) {
      await expect(p.keyDown(bad), `down ${bad}`).rejects.toThrow(W.WriteError);
      await expect(p.keyUp(bad), `up ${bad}`).rejects.toThrow(W.WriteError);
    }
    expect(sim.transcript.filter(([w]) => w === "in").length).toBe(0); // not a byte sent
    expect(sim.fnCalls).toEqual([]);
  });

  it("readPanel: the display's three peeks and the run flag; the glass text unstripped, its fields where they sit", async () => {
    const { sim, d } = unit(null, { screen: "PUMP00" }, 1000);
    const at = sim.transcript.length;
    const r = await readPanel(d);
    expect({ screen: r.screen, running: r.running }).toEqual({ screen: "PUMP00          00 120  ", running: false });
    expect(r.display.field0).toBe("PUMP00  ");
    expect(sim.transcript.slice(at).filter(([w]) => w === "in").length).toBe(4);
    sim.setRunning(true);
    const p = await readPanel(d);
    expect(p.running).toBe(true);
    expect(p.display.field0).toBe(PLAYING_TEXT.padEnd(8, " "));
  });

  it("ensure(check) loads the stub again after a power cycle, and not otherwise; keys never load it", async () => {
    const { sim, d } = unit(null, {}, 1000);
    const p = new Panel(d, K.simClock(sim.clock));
    await p.press("PLAY"); // through the idle bytes: no writer
    expect(sim.running()).toBe(true);
    expect(p.loaded).toBe(false);
    await p.ensure();
    let at = sim.transcript.length;
    await p.ensure(true);
    expect(sim.transcript.slice(at).filter(([w]) => w === "in").length).toBe(1); // one peek, no load
    sim.powerCycle();
    at = sim.transcript.length;
    await p.ensure(true);
    expect(sim.transcript.slice(at).filter(([w]) => w === "in").length).toBeGreaterThan(5); // the peek, then the load
    await p.press("STOP");
    expect(sim.running()).toBe(false);
    expect(sim.violations).toEqual([]);
  });

  it("whileStopped: before and after; a failure while playing is the playing refusal", async () => {
    const { sim, d } = unit(null, {}, 1000);
    expect(await whileStopped(d, async () => 7)).toBe(7);
    await expect(
      whileStopped(d, async () => {
        sim.setRunning(true); // started during the read: its bytes are not used
        return 7;
      }),
    ).rejects.toBeInstanceOf(UnitPlaying);
    await expect(
      whileStopped(d, async () => {
        throw new Error("flash range 0x3c1e3d65+4 is outside 0..0x2000000");
      }),
    ).rejects.toBeInstanceOf(UnitPlaying);
    sim.setRunning(false);
    await expect(whileStopped(d, async () => Promise.reject(new Error("other")))).rejects.toThrow("other");
  });

  it("checkedReader: the run flag checked at most once per interval", async () => {
    const { sim, d } = unit(null, {}, 1000);
    let t = 0;
    let reads = 0;
    const r = checkedReader(d, async () => ++reads, 1000, () => t);
    const peeks = () => sim.transcript.filter(([w]) => w === "in").length;
    const at = peeks();
    await r();
    await r();
    expect(peeks() - at).toBe(1);
    sim.setRunning(true);
    await r(); // not yet due
    t = 1000;
    await expect(r()).rejects.toBeInstanceOf(UnitPlaying);
    expect(reads).toBe(3);
  });

  it("refuseIfPlaying", async () => {
    const { sim, d } = unit(null, {}, 1000);
    await refuseIfPlaying(d);
    sim.setRunning(true);
    await expect(refuseIfPlaying(d)).rejects.toBeInstanceOf(UnitPlaying);
    await expect(refuseIfPlaying(d)).rejects.toThrow(PLAYING);
  });
});
