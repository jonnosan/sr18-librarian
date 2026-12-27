/**
 * What was tried on a unit (src/claims.ts): one row for each key and each held key, the rows the page's code names, and the README's tables, which are
 * made from it: `UPDATE_README=1 npx vitest run tests/claims.test.ts` writes them anew.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type Claims, claimRows, claimRowsIn } from "jtx-panel-kit/core/claims";
import { CLAIMS, KEY_CLAIMS, KEY_CLAIM_NAMES, LATCH_TESTED, TESTED_KEYS, claim } from "../src/claims";
import { LATCHABLE, LATCH_TESTED as LAYOUT_LATCH_TESTED } from "../src/panel/layout";
import { KEYS, REFUSED_KEYS, TESTED_KEYS as STUB_TESTED_KEYS } from "../src/write/stub";

const PATH = new URL("../README.md", import.meta.url), sorted = (x: Iterable<number>) => [...x].sort((a, b) => a - b);
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));

describe("the claims", () => {
  it("one for each key code but RECORD SETUP's, and one for each key that can be held", () => {
    expect(sorted(KEY_CLAIM_NAMES.keys())).toEqual(sorted(Object.values(KEYS).filter((c) => !REFUSED_KEYS.has(c))));
    expect(sorted(TESTED_KEYS)).toEqual(sorted(KEY_CLAIM_NAMES.keys()));
    expect(new Set(LATCH_TESTED)).toEqual(new Set(LATCHABLE));
    expect([STUB_TESTED_KEYS, LAYOUT_LATCH_TESTED]).toEqual([TESTED_KEYS, LATCH_TESTED]);
    expect(claim("key:9")).toBeUndefined();
  });
  it("every one that counts as tried says when, and with which version of the page; the others don't claim it", () => {
    for (const [id, c] of Object.entries({ ...(CLAIMS as Claims), ...KEY_CLAIMS })) {
      expect(c.part.length, id).toBeGreaterThan(5);
      if (c.unit) expect(c.how, id).toMatch(/^Version 1, \d+ Dec 2026: ./);
      expect(c.part + c.how, id).not.toContain("|"); // it would end a cell of the README's table
    }
    // what version 2 does in a way of its own begins again
    expect(Object.entries(CLAIMS as Claims).filter(([, c]) => !c.unit).map(([id]) => id).sort()).toEqual(["firmware.from-1.01", "keys.lost-answer", "link.watch", "midi.permission", "page.version-2", "soundrom.other-versions", "xr20"]);
  });
  it("each that the code names is there", () => {
    let n = 0;
    for (const f of sources("src")) for (const m of readFileSync(f, "utf8").matchAll(/isTested\("([^"]+)"\)|claim `([a-z][^`$]+)`| of="([^"]+)"/g)) {
      n++;
      expect(claim((m[1] ?? m[2] ?? m[3])!), `${f}: ${m[0]}`).toBeDefined();
    }
    expect(n).toBeGreaterThan(20);
  });
});

describe("the README", () => {
  const HEAD = "| Part | On a real unit | How |\n|---|---|---|\n", KEYS_HEAD = "| Key | On a real unit | What it did |\n|---|---|---|\n";
  /** the keys that did the same, in one row */
  const keyRows = () => {
    const by = new Map<string, string[]>();
    for (const c of Object.values(KEY_CLAIMS)) by.set(`${c.unit ? "yes" : "no"} | ${c.how}`, [...(by.get(`${c.unit ? "yes" : "no"} | ${c.how}`) ?? []), c.part.replace(/, pressed$/, "")]);
    return [...by].map(([how, names]) => `| ${names.join(", ")} | ${how} |`);
  };
  const table = (text: string, head: string) => { const at = text.indexOf(head) + head.length, end = text.indexOf("\n\n", at); return { at, end, rows: text.slice(at, end).split("\n") }; };
  it("has exactly these rows", () => {
    let readme = readFileSync(PATH, "utf8");
    if (process.env.UPDATE_README) {
      for (const [head, rows] of [[HEAD, claimRows(CLAIMS)], [KEYS_HEAD, keyRows()]] as const) { const t = table(readme, head); readme = readme.slice(0, t.at) + rows.join("\n") + readme.slice(t.end); }
      writeFileSync(PATH, readme);
    }
    expect(claimRowsIn(readme)).toEqual(claimRows(CLAIMS));
    expect(table(readme, KEYS_HEAD).rows).toEqual(keyRows());
  });
});
