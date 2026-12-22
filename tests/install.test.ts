/**
 * vectors/install.json: jtx-remote's install and factory_rom over the bank builder's outputs, against its
 * simulator, both stubs: a fresh install, the same again (nothing to write), an earlier song (refused without
 * `was`, then put back with it), a run stopped by a piece that did not land and run again, a foreign sector
 * (refused, then allowed with putBack), a note arriving mid-write (v1 verify fails; v2 is not moved), and
 * factoryRom (report, refused without `was`, put back with it). Same frames, logs, errors and final NOR.
 */
import { describe, expect, it } from "vitest";
import { fromHex } from "../src/core/wire";
import { ForeignDump, factoryRom, install, planInstall } from "../src/write/install";
import { WriteError } from "../src/write/stub";
import { vector } from "./helpers";
import { bankDump, bankRom, buildOf, norSha, sha, stubOf, transcriptOf, unit, untimed } from "./writer-helpers";

const v = vector("install.json");

describe("install and factoryRom match jtx-remote (vectors/install.json)", () => {
  const img = bankRom();
  it("the dump is the vectors' synthetic ROM", () => expect(sha(img)).toBe(v.dump_sha256));

  for (const c of v.cases) {
    it(c.name, async () => {
      const dump = await bankDump(img);
      const { sim, d } = unit(img, { garblePokes: c.garble_pokes, noteBeforeOps: c.note_before_ops });
      for (const [at, h] of c.poke_nor ?? []) sim.writeNor(at, fromHex(h));
      for (const r of c.runs) {
        const at = sim.transcript.length;
        const logs: string[] = [];
        const opts = {
          log: (l: string) => logs.push(l), stub: stubOf(r.stub), was: (r.was ?? []).map(buildOf), putBack: r.put_back ?? 0,
          norEnd: v.nor_end, clock: () => sim.clock.t,
        };
        let err: WriteError | null = null;
        let bad: number[] | undefined;
        try {
          if (r.do === "install") await install(d, dump.read, buildOf(r.build), opts);
          else bad = await factoryRom(d, dump.read, { ...opts, go: r.go });
        } catch (e) {
          if (!(e instanceof WriteError)) throw e;
          err = e;
        }
        const label = `${c.name}: ${r.do} ${r.build ?? ""}`;
        expect(err?.name ?? null, label).toBe(r.error ?? null);
        expect(err?.message ?? null, label).toBe(r.message ?? null);
        if (r.sectors) expect((err as ForeignDump).sectors, label).toEqual(r.sectors);
        if (r.do === "factory_rom") expect(bad ?? null, label).toEqual(r.bad ?? null);
        expect(transcriptOf(sim, at), label).toEqual({ digest: r.digest, frames: r.frames, kinds: r.kinds, head: r.head });
        expect(untimed(logs), label).toEqual(untimed(r.logs));
        expect(sim.bank, label).toBe(r.bank);
        expect(sha(sim.nor.read(0, v.nor_end)), label).toBe(r.rom_sha256);
        expect(norSha(sim), label).toBe(r.nor_sha256);
        expect(sim.violations.length, label).toBe(r.violations);
      }
    });
  }

  it("planInstall over each bank case's build gives the Python's sectors and edits", async () => {
    const dump = await bankDump(img);
    for (const c of vector("bank.json").cases.filter((x: any) => x.install)) {
      const p = await planInstall(dump.read, buildOf(c.name));
      const { hash16 } = await import("../src/write/hash");
      expect(p.sectors.map(([s, t]) => [s, hash16(t), sha(t)]), c.name).toEqual(c.install.sectors);
      expect(p.edits.map((e) => [e.flash, e.bytes.length, sha(e.bytes), e.label]), c.name).toEqual(c.install.edits);
    }
  });
});
