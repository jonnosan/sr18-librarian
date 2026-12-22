/**
 * vectors/factory.json: jtx-remote's check_factory against its simulator (the bank builder's ROM as the unit's):
 * a factory unit (both stubs), one sector edited (both stubs), a note moving the v1 latch mid-sweep (with and
 * without an edit: the differing sector is hashed again), two (not unknown), three of four (unknown), another
 * sound ROM's set (unknown), and the embedded SOUNDROM V1.06d set on a 4-sector sweep (refused). Same frames, logs,
 * progress, report and errors. Also the page's copy of the embedded set, hash for hash.
 */
import { describe, expect, it } from "vitest";
import { fromHex } from "../src/core/wire";
import { SOUNDROM_V106D, hashesOf, tableFromImage, type FactorySet } from "../src/rom/factory";
import { checkFactory, factoryRom, type FactoryReport } from "../src/write/install";
import { V1, WriteError } from "../src/write/stub";
import { pattern, vector } from "./helpers";
import { bankDump, bankRom, norSha, sha, stubOf, transcriptOf, unit, untimed } from "./writer-helpers";

const v = vector("factory.json");

describe("checkFactory matches jtx-remote (vectors/factory.json)", () => {
  const img = bankRom();
  it("the unit's ROM is the vectors' synthetic ROM", () => expect(sha(img)).toBe(v.dump_sha256));

  it("the embedded set is jtx-remote's SOUNDROM V1.06d, hash for hash", () => {
    expect(SOUNDROM_V106D.name).toBe("SOUNDROM V1.06d");
    expect(SOUNDROM_V106D.provenance).toBe(v.v106d.provenance);
    expect(SOUNDROM_V106D.provenance).toContain("one unit's dump");
    expect(SOUNDROM_V106D.sha256).toBe(v.v106d.sha256);
    expect([...SOUNDROM_V106D.hashes]).toEqual(v.v106d.hashes);
    expect(SOUNDROM_V106D.hashes.length).toBe(252);
  });

  it("tableFromImage and hashesOf give the Python's sets", async () => {
    expect(tableFromImage(img, "sim", v.nor_end).hashes).toEqual(v.tables.sim.hashes);
    expect(tableFromImage(pattern({ n: v.nor_end, mul: 7, add: 3 }), "other", v.nor_end).hashes).toEqual(v.tables.other.hashes);
    expect(await hashesOf((await bankDump(img)).read, v.nor_end)).toEqual(v.tables.sim.hashes);
  });

  const tables: Record<string, FactorySet> = {
    sim: { name: v.tables.sim.name, provenance: "", sha256: "", hashes: v.tables.sim.hashes },
    other: { name: v.tables.other.name, provenance: "", sha256: "", hashes: v.tables.other.hashes },
    v106d: SOUNDROM_V106D,
  };

  for (const c of v.cases) {
    it(c.name, async () => {
      const { sim, d } = unit(img, { noteBeforeOps: c.note_before_ops ?? [], noteBank: c.note_bank ?? 0x10 });
      for (const [at, h] of c.poke_nor ?? []) sim.writeNor(at, fromHex(h));
      const logs: string[] = [];
      const seen: [number, number][] = [];
      let rep: FactoryReport | null = null;
      let err: WriteError | null = null;
      try {
        rep = await checkFactory(d, tables[c.table] as FactorySet, {
          stub: stubOf(c.stub), log: (l) => logs.push(l), norEnd: v.nor_end, clock: () => sim.clock.t,
          progress: (k, n) => void seen.push([k, n]),
        });
      } catch (e) {
        if (!(e instanceof WriteError)) throw e;
        err = e;
      }
      expect(rep).toEqual(c.report ?? null);
      expect(err?.name ?? null).toBe(c.error ?? null);
      expect(err?.message ?? null).toBe(c.message ?? null);
      expect(transcriptOf(sim, 0)).toEqual({ digest: c.digest, frames: c.frames, kinds: c.kinds, head: c.head });
      expect(untimed(logs)).toEqual(untimed(c.logs));
      expect(seen).toEqual(c.progress);
      expect(sim.bank).toBe(c.bank);
      expect(norSha(sim)).toBe(c.nor_sha256);
      expect(sim.violations.length).toBe(c.violations);
    });
  }

  it("factoryRom still reports through the shared sweep, with scan events", async () => {
    const { sim, d } = unit(img);
    sim.writeNor(0xc0000, [0]);
    const scans: number[] = [];
    const bad = await factoryRom(d, (await bankDump(img)).read, {
      stub: V1, norEnd: v.nor_end, clock: () => sim.clock.t,
      progress: (e) => void (e.kind === "scan" && scans.push(e.sector)),
    });
    expect(bad).toEqual([0xc0000]);
    expect(scans).toEqual([0x80000, 0xa0000, 0xc0000, 0xe0000]);
  });
});
