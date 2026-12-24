/**
 * The README's "What was tried on a unit" tables are made from src/tested.ts (every claim, the keys' too) and must say
 * the same: `UPDATE_README=1 npx vitest run tests/readme-claims.test.ts` rewrites them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CLAIMS } from "../src/tested";

const PATH = new URL("../README.md", import.meta.url);
const esc = (s: string) => s.replace(/\|/g, "\\|");

export function claimTables(): string {
  const tried = CLAIMS.filter((c) => c.tested);
  const not = CLAIMS.filter((c) => !c.tested);
  return [
    "| ID | What | Tried on a unit | How |",
    "|---|---|---|---|",
    ...tried.map((c, i) => `| T${i + 1} | ${esc(c.what)} | ${c.tested!.date} | ${esc(c.tested!.how)} |`),
    "",
    "Not tried on a unit yet (marked untested on the page):",
    "",
    "| ID | What |",
    "|---|---|",
    ...not.map((c, i) => `| U${i + 1} | ${esc(c.what)} |`),
  ].join("\n");
}

describe("the README's tested tables", () => {
  it("are made from src/tested.ts", () => {
    const readme = readFileSync(PATH, "utf8");
    const start = readme.indexOf("| ID | What | Tried on a unit | How |");
    const end = readme.indexOf("\n\n", readme.indexOf("| ID | What |\n|---|---|", start));
    expect(start).toBeGreaterThan(0);
    const want = claimTables();
    if (process.env.UPDATE_README) writeFileSync(PATH, readme.slice(0, start) + want + readme.slice(end));
    else expect(readme.slice(start, end)).toBe(want);
  });
});
