/**
 * vectors/restore.json: jtx-remote's restore_image on a built restore and on broken ones, and restore into the
 * serial flash (1 MB and 128 KB user memories) against its simulator. Same checks, frames, logs and final flash.
 */
import { describe, expect, it } from "vitest";
import { fromHex } from "../src/core/wire";
import { restore, restoreImage } from "../src/write/restore";
import { WriteError } from "../src/write/stub";
import { pattern, vector } from "./helpers";
import { sha, transcriptOf, unit, untimed } from "./writer-helpers";

const v = vector("restore.json");

describe("restore matches jtx-remote (vectors/restore.json)", () => {
  for (const c of v.images) {
    it(`restoreImage: ${c.name}`, () => {
      const syx = fromHex(c.syx);
      if (c.error === undefined) {
        const r = restoreImage(syx);
        expect([r.blocks, r.image.length, sha(r.image)]).toEqual([c.blocks, c.len, c.sha256]);
      } else if (c.error === "WriteError") {
        expect(() => restoreImage(syx)).toThrow(new WriteError(c.message));
      } else {
        expect(() => restoreImage(syx)).toThrow(); // the Python's own parse error (ValueError): refused here too
      }
      let small: number | string;
      try {
        small = restoreImage(syx, 0x20000 / 64).blocks;
      } catch (e) {
        if (!(e instanceof WriteError)) throw e;
        small = e.message;
      }
      expect(small, "against a 128 KB user memory").toEqual(c.fs_128kb);
    });
  }
  for (const r of v.runs) {
    it(`restore: ${r.name}`, async () => {
      const syx = fromHex(v.images.find((x: any) => x.name === (r.name === "two_files" ? "two_files" : "bank")).syx);
      const { sim, d } = unit(null, { sf: pattern({ n: r.sf_len, mul: 7, add: 3 }) });
      const logs: string[] = [];
      await restore(d, syx, { log: (l) => logs.push(l), clock: () => sim.clock.t });
      expect(transcriptOf(sim, 0)).toEqual({ digest: r.digest, frames: r.frames, kinds: r.kinds, head: r.head });
      expect(untimed(logs)).toEqual(untimed(r.logs));
      expect(sha(sim.sf)).toBe(r.sf_sha256);
      expect(sim.violations.length).toBe(r.violations);
    });
  }
});

describe("an Akai XR20 takes the same restore (writes allowed; untested on a unit)", () => {
  it("restore into the serial flash, with the XR20's reply header", async () => {
    const r = v.runs[0];
    const syx = fromHex(v.images.find((x: any) => x.name === (r.name === "two_files" ? "two_files" : "bank")).syx);
    const { sim, d } = unit(null, { sf: pattern({ n: r.sf_len, mul: 7, add: 3 }), product: "xr20" });
    await restore(d, syx, { log: () => {}, clock: () => sim.clock.t });
    expect(sha(sim.sf)).toBe(r.sf_sha256);
    expect(sim.violations.length).toBe(r.violations);
    expect(d.lastHeader).toBe("xr20");
    expect((await d.identify()).product).toBe("Akai XR20");
  });
});
