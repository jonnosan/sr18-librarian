/**
 * vectors/rmw.json: jtx-remote's rmw_sector against its simulator, both stubs: a clean rewrite, one in bank 5, a
 * wrong base (nothing erased), a piece that did not land and the run again from the read-back base, a DMA that
 * never stops, a sector below the sound ROM, and a note arriving just before the erase (it moves v1's erase to
 * another bank; v2 is not moved). The TS rmwSector against the TS sim must give the same frames, errors, logs and NOR.
 */
import { describe, expect, it } from "vitest";
import { WriteError, loadWriter, peekSector, SECTOR } from "../src/write/stub";
import { rmwSector } from "../src/write/sector";
import { vector } from "./helpers";
import { bankRom, norSha, sha, stubOf, transcriptOf, unit, untimed } from "./writer-helpers";

const cases = vector<any[]>("rmw.json");
const RMW_AT = 0xa0000;

function target(img: Uint8Array): Uint8Array {
  const t = img.slice(RMW_AT, RMW_AT + SECTOR);
  for (let i = 0; i < 32; i++) t[0x10 + i] = i;
  t[0x10000 + 5] = (t[0x10000 + 5] as number) ^ 0x5a;
  t.fill(0xff, 0x18000);
  return t;
}

describe("rmwSector matches jtx-remote (vectors/rmw.json)", () => {
  const img = bankRom();
  for (const c of cases) {
    it(c.name, async () => {
      const { sim, d } = unit(img, { garblePokes: c.garble_pokes, noteBeforeOps: c.note_before_ops });
      if (c.at !== RMW_AT && c.at >= 0x80000) sim.writeNor(c.at, img.subarray(RMW_AT, RMW_AT + SECTOR));
      sim.dmaStuck = !!c.dma_stuck;
      const stub = stubOf(c.stub);
      const t = target(img);
      expect(sha(t)).toBe(c.target_sha256);
      let base = c.base === "target" ? t : img.subarray(RMW_AT, RMW_AT + SECTOR);
      await loadWriter(d, stub);
      for (const [k, run] of c.runs.entries()) {
        const at = sim.transcript.length;
        const logs: string[] = [];
        let err: WriteError | null = null;
        try {
          if (k) {
            base = await peekSector(d, c.at, SECTOR, stub);
            expect(sha(base)).toBe(run.base_sha256);
          }
          await rmwSector(d, c.at, t, base, { log: (l) => logs.push(l), stub, clock: () => sim.clock.t });
        } catch (e) {
          if (!(e instanceof WriteError)) throw e;
          err = e;
        }
        expect(err?.name ?? null).toBe(run.error ?? null);
        expect(err?.message ?? null).toBe(run.message ?? null);
        expect(transcriptOf(sim, at)).toEqual({ digest: run.digest, frames: run.frames, kinds: run.kinds, head: run.head });
        expect(untimed(logs)).toEqual(untimed(run.logs));
        expect(sim.bank).toBe(run.bank);
        expect(sha(sim.nor.read(Math.max(c.at, 0), SECTOR))).toBe(run.sector_sha256);
        expect(norSha(sim)).toBe(run.nor_sha256);
        expect(sim.violations.length).toBe(run.violations);
      }
    });
  }
});
