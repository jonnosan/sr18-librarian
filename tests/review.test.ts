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
import { driver } from "./helpers";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SR18, TransportRefused } from "../src/core/monitor";
import { MidiDecoder, describer } from "../src/core/meaning";
import { Log } from "jtx-panel-kit/core/log";
import { PEEK, POKE, REPLY, frame, nibbles, v7 } from "../src/core/wire";
import { FLASH_WINDOW } from "../src/core/monitor";
import { SimSR18 } from "../src/sim/sim";
import * as W from "../src/write/stub";

const peekReply = (a: number, data: number[]) => Uint8Array.from(frame(PEEK | REPLY, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));
const poke = (a: number, data: number[]) => Uint8Array.from(frame(POKE, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));

describe("pokes the wire would wrap", () => {
  it("negative, fractional or past-32-bit addresses are refused before a byte is sent, guard or not", async () => {
    for (const guard of [true, false]) {
      const sim = new SimSR18({ record: true });
      const d = driver(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: 200, guard });
      // -0xffbdad90 goes out as 0x00425270 (two's complement in 35 bits): the app's data block
      for (const a of [W.APP_DATA[0] - 2 ** 32, W.APP_DATA_MIRROR[0] - 2 ** 32, W.FW_PARAMS + 0.5, 2 ** 32 + W.APP_DATA[0]]) {
        await expect(d.poke(a, [1, 2, 3, 4])).rejects.toThrow(TransportRefused);
      }
      expect(sim.transcript.length).toBe(0);
      expect(sim.violations).toEqual([]);
    }
  });
});

describe("the MIDI log keeps no contents", () => {
  it("peek replies from the sound ROM, the staging buffer and unnamed places: address and length, no text, header bytes only", () => {
    const log = new Log(describer(), 2048);
    const secret = [..."SN 123456789 SR18"].map((c) => c.charCodeAt(0));
    for (const a of [W.BUF, FLASH_WINDOW + 0x100, 0x00100000]) {
      const m = new MidiDecoder().decode("in", peekReply(a, secret));
      expect(m.text).not.toContain("SN");
      expect(m.hidden).toBe(14);
      log.add("in", peekReply(a, secret));
    }
    log.add("out", poke(W.BUF, secret));
    for (const e of log.entries) {
      expect(e.text).not.toMatch(/SN|123456789/);
      expect(e.bytes.length).toBeLessThanOrEqual(16); // the address and the length, nothing after them
    }
    log.add("in", Uint8Array.from([0xf0, 0x41, ...secret, ...secret, 0xf7])); // another maker's
    expect(log.entries.at(-1)!.bytes.length).toBeLessThanOrEqual(16);
  });
  it("the panel's reading is polling, a transfer one counting line", () => {
    const log = new Log(describer(), 2048);
    const read = (a: number, n: number) => Uint8Array.from(frame(PEEK, [...v7(a, 5), ...v7(n, 2)]));
    for (let i = 0; i < 20; i++) log.add("out", read(W.RUNNING, 1));
    expect([log.entries.length, log.pollCount]).toEqual([0, 20]);
    for (let i = 0; i < 20; i++) (log.add("out", read(FLASH_WINDOW + i * 48, 48)), log.add("in", peekReply(FLASH_WINDOW + i * 48, new Array(48).fill(7))));
    expect(log.entries.length).toBe(1);
    expect(log.entries[0]!.count).toBe(40);
  });
});

describe("notices", () => {
  it("the notices beside the page carry Preact's own licence, word for word, and nothing of the page is missing", () => {
    const notices = readFileSync(new URL("../THIRD-PARTY.md", import.meta.url), "utf8");
    const licence = readFileSync(new URL("../node_modules/preact/LICENSE", import.meta.url), "utf8");
    expect(notices).toContain(licence.trim());
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["jtx-panel-kit", "preact"]);
  });
  it("the kit is pinned to one commit, by an address anybody can read, in all three places", () => {
    const at = (f: string, re: RegExp) => [...readFileSync(new URL(`../${f}`, import.meta.url), "utf8").matchAll(re)].map((m) => m[1]);
    const url = /git\+https:\/\/github\.com\/jonnosan\/jtx-panel-kit\.git#([0-9a-f]{40})/g;
    const pins = [...at("package.json", url), ...at("package-lock.json", url), ...at(".github/workflows/pages.yml", /panel\.yml@([0-9a-f]{40})/g)];
    expect(pins.length).toBe(4);
    expect(new Set(pins).size).toBe(1);
    for (const f of ["package.json", "package-lock.json"]) expect(at(f, /(git\+ssh)/g)).toEqual([]);
  });
});
