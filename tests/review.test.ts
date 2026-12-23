/**
 * The review of the safety and feature work (23 Dec 2026): what each finding fixed, held by a test.
 *
 * - Pokes: an address the wire would wrap (negative, fractional, past 32 bits) never goes out, guard or not; the
 *   tab-closing poke-and-call keeps every rule a poke has, and sends nothing to a unit that hasn't answered.
 * - Ports: a same-named port that was there all along is never taken for the one that went.
 * - The MIDI log: contents (sound ROM, staging buffer, unnamed places) show as address and length only; an empty
 *   message still counts against the limit.
 * - Credits: every package in package.json is credited, and the notices file carries Preact's own licence.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SR18, TransportRefused } from "../src/core/monitor";
import { samePort } from "../src/core/port";
import { MidiDecoder } from "../src/core/midimeaning";
import { MidiLog, LOG_CAP_BYTES } from "../src/core/midilog";
import { PEEK, POKE, REPLY, frame, nibbles, v7 } from "../src/core/wire";
import { FLASH_WINDOW } from "../src/core/monitor";
import { SimSR18 } from "../src/sim/sim";
import * as W from "../src/write/stub";
import { CREDITS } from "../src/ui/HelpView";

const peekReply = (a: number, data: number[]) => Uint8Array.from(frame(PEEK | REPLY, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));
const poke = (a: number, data: number[]) => Uint8Array.from(frame(POKE, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));

describe("pokes the wire would wrap", () => {
  it("negative, fractional or past-32-bit addresses are refused before a byte is sent, guard or not", async () => {
    for (const guard of [true, false]) {
      const sim = new SimSR18({ record: true });
      const d = new SR18(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, guard });
      // -0xffbdad90 goes out as 0x00425270 (two's complement in 35 bits): the app's data block
      for (const a of [W.APP_DATA[0] - 2 ** 32, W.APP_DATA_MIRROR[0] - 2 ** 32, W.FW_PARAMS + 0.5, 2 ** 32 + W.APP_DATA[0]]) {
        await expect(d.poke(a, [1, 2, 3, 4])).rejects.toThrow(TransportRefused);
      }
      expect(sim.transcript.length).toBe(0);
      expect(sim.violations).toEqual([]);
    }
  });

  it("the tab-closing poke and call: the same rules, and nothing to a unit that hasn't answered", async () => {
    const sim = new SimSR18({ record: true });
    const d = new SR18(sim, { now: () => sim.clock.t * 1000, requireAnswer: true });
    expect(d.pokeAndCallAtOnce(W.FW_PARAMS, W.u32s(8, W.BROADCAST, W.KEY_UP, 48), W.FW_CODE)).toBe(false);
    expect(sim.transcript.length).toBe(0);
    expect((await d.pingState()).state).toBe("ok");
    for (const a of [W.APP_DATA[0], W.APP_DATA_MIRROR[0] + 8, 0x100, W.APP_DATA[0] - 2 ** 32]) {
      expect(() => d.pokeAndCallAtOnce(a, [1, 2, 3, 4], W.FW_CODE)).toThrow(TransportRefused);
    }
    expect(() => d.pokeAndCallAtOnce(W.STAGING_LO, new Array(49).fill(0), W.FW_CODE)).toThrow(TransportRefused);
    await W.loadWriter(d);
    const calls = sim.fnCalls.length;
    expect(d.pokeAndCallAtOnce(W.FW_PARAMS, W.u32s(8, W.BROADCAST, W.KEY_UP, 48), W.FW_CODE)).toBe(true);
    expect(sim.fnCalls.slice(calls)).toEqual([[W.BROADCAST, W.KEY_UP, 48]]); // the key-up ran, with no reply awaited
    expect(d.stale).toBe(true); // the next request reads past the two replies first
    expect(sim.violations).toEqual([]);
  });
});

describe("ports", () => {
  it("a same-named port that was there all along is never taken for the one that went", () => {
    const twins = [
      { id: "a", name: "USB MIDI" },
      { id: "b", name: "USB MIDI" },
    ];
    // the chosen "a" goes; "b" (the other interface, listed while "a" was there) stays: not taken
    expect(samePort([twins[1]!], "a", "USB MIDI", new Set(["a", "b"]))).toBe("a");
    // "a" comes back with a new id: the one new port of that name is taken
    expect(samePort([twins[1]!, { id: "a2", name: "USB MIDI" }], "a", "USB MIDI", new Set(["a", "b"]))).toBe("a2");
    // a single interface back with a new id, as before
    expect(samePort([{ id: "x2", name: "Interface" }], "x1", "Interface", new Set(["x1"]))).toBe("x2");
  });
});

describe("the MIDI log keeps no contents", () => {
  it("peek replies from the sound ROM, the staging buffer and unnamed places: address and length, no text, header bytes only", () => {
    const log = new MidiLog({ capBytes: LOG_CAP_BYTES });
    const secret = [..."SN 123456789 SR18"].map((c) => c.charCodeAt(0));
    for (const a of [W.BUF, FLASH_WINDOW + 0x100, 0x00100000]) {
      const m = new MidiDecoder().decode("in", peekReply(a, secret));
      expect(m.text).not.toContain("SN");
      expect(m.hidden).toBe(14);
      log.take({ dir: "in", bytes: peekReply(a, secret), t: 0 });
    }
    const p = new MidiDecoder().decode("out", poke(W.BUF, secret));
    expect(p.hidden).toBe(14);
    log.take({ dir: "out", bytes: poke(W.BUF, secret), t: 0 });
    const text = log.toText({ every: true, header: [] });
    expect(text).not.toMatch(/SN|123456789/);
    // the address and length stay: 14 bytes of hex and the message's length
    expect(text).toContain("… (");
  });

  it("an empty message still counts against the limit", () => {
    const log = new MidiLog({ capBytes: 64 });
    for (let i = 0; i < 1000; i++) log.take({ dir: "in", bytes: new Uint8Array(0), t: i });
    expect(log.all.lines.length).toBeLessThanOrEqual(64);
    expect(log.folded.lines.length).toBeLessThanOrEqual(64);
  });
});

describe("credits", () => {
  it("every package in package.json is credited in Help", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    const names = CREDITS.map((c) => c.name.toLowerCase());
    for (const dep of [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)]) {
      expect(names, dep).toContain(dep.toLowerCase());
    }
  });

  it("the notices file next to the page carries Preact's own licence, word for word", () => {
    const notices = readFileSync(new URL("../public/THIRD-PARTY-NOTICES.txt", import.meta.url), "utf8");
    const licence = readFileSync(new URL("../node_modules/preact/LICENSE", import.meta.url), "utf8");
    const version = (JSON.parse(readFileSync(new URL("../node_modules/preact/package.json", import.meta.url), "utf8")) as { version: string }).version;
    expect(notices).toContain(licence.trim());
    expect(notices).toContain(`Preact ${version}`);
  });
});
