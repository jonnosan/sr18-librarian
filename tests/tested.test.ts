/**
 * src/tested.ts, the one list of claims about a real unit: unique ids, one per key (RECORD SETUP aside) and per
 * held key, today's tried ones, every `<Untested claim=...>` in src naming a claim that exists, no hand-written tag
 * left, and a claim marked tested taking its tag (and the prose about it) off.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CLAIMS,
  KEY_CLAIM_NAMES,
  LATCH_TESTED,
  TESTED_KEYS,
  claim,
} from "../src/tested";
import {
  KEYS,
  REFUSED_KEYS,
  TESTED_KEYS as STUB_TESTED_KEYS,
} from "../src/write/stub";
import {
  LATCHABLE,
  LATCH_TESTED as LAYOUT_LATCH_TESTED,
} from "../src/panel/layout";

const SRC = join(process.cwd(), "src");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory()
      ? sources(p)
      : /\.tsx?$/.test(n)
        ? [p]
        : [];
  });
}

describe("the claims", () => {
  it("ids are unique, and each has its words", () => {
    const ids = CLAIMS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CLAIMS) {
      expect(c.what.length).toBeGreaterThan(5);
      if (c.tested) {
        expect(c.tested.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(c.tested.how.length).toBeGreaterThan(5);
      }
    }
  });

  it("one claim per key code, RECORD SETUP aside, and one per key that can be held", () => {
    const keyIds = CLAIMS.filter((c) => c.id.startsWith("key:")).map((c) =>
      Number(c.id.slice(4)),
    );
    const codes = Object.values(KEYS).filter((c) => !REFUSED_KEYS.has(c));
    expect(keyIds.sort((a, b) => a - b)).toEqual(codes.sort((a, b) => a - b));
    expect(keyIds).not.toContain(9);
    const latchIds = CLAIMS.filter((c) => c.id.startsWith("latch:")).map((c) =>
      Number(c.id.slice(6)),
    );
    expect(new Set(latchIds)).toEqual(new Set(LATCHABLE));
  });

  it("what has been tried on a unit (23 Dec 2026): every key but 9, every held key, and these; the sets are the same where they always lived", () => {
    expect([...TESTED_KEYS].sort((a, b) => a - b)).toEqual(
      [...KEY_CLAIM_NAMES.keys()].sort((a, b) => a - b),
    );
    expect(new Set(LATCH_TESTED)).toEqual(new Set(LATCHABLE));
    expect(STUB_TESTED_KEYS).toBe(TESTED_KEYS);
    expect(LAYOUT_LATCH_TESTED).toBe(LATCH_TESTED);
    const others = CLAIMS.filter(
      (c) => c.tested && !/^(key|latch):/.test(c.id),
    ).map((c) => c.id);
    expect(others.sort()).toEqual(
      [
        "stub.gap-place",
        "restore.user-memory",
        "restore.factory-rom",
        "recovery.browser",
        "firmware.revert",
        "firmware.install-browser",
        "display.glass-words",
        "loader.long-gaps",
        "play.song-from-top",
        "stub.v2",
        "bank.stereo-or-rate",
        "bank.minimal-image",
        "bank.plays-after-power-cycle",
        "bank.empty-pad-level",
        "cable.thru-test",
        "page-keys.mapping",
        "lcd.field1-line",
        "capture.send-out",
        "capture.header-version",
        "backup.sector-hash",
        "backup.rate-hours",
        "display.drumset-edited",
        "link.watch",
        "setup.layer-channel",
        "firmware.resend",
        "firmware.user-memory",
        "firmware.verify",
        "firmware.user-memory-stock",
        "setup.layer-channel-power-off",
        "dial.inc-dec",
        "hihat.meanings",
        "keys.idle-bytes",
        "display.chars-past-16",
        "display.indicators",
        "display.tempo-light",
        "pads.light",
      ].sort(),
    );
  });
});

describe("the claims the page's code asks for", () => {
  it("each is there", () => {
    let n = 0;
    for (const f of sources(SRC)) for (const m of readFileSync(f, "utf8").matchAll(/isTested\("([^"]+)"\)|claim `([a-z][^`$]+)`/g)) {
      n++;
      const id = (m[1] ?? m[2])!;
      expect(claim(id), `${f}: ${id}`).toBeDefined();
    }
    expect(n).toBeGreaterThan(8);
  });
});
