/**
 * The install journal across runs: a part-written sector stays named until a run verifies it, also when the next run
 * is another build or uses the other stub (the journal is then replaced, the sector carried over).
 */
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/rom/dumpstore";
import { InstallJournal } from "../src/write/journal";

const img = (b: number) => new Uint8Array(16).fill(b);

describe("InstallJournal", () => {
  it("carries a part-written sector into a run of another build or stub until it is verified", async () => {
    const store = new MemoryStore("unit");
    const j = new InstallJournal(store);
    await j.begin([[0xa0000, img(1)], [0xc0000, img(2)]], 1);
    await j.note({ sector: 0xa0000, base: 7, target: 8, state: "erasing" });
    expect(j.partWritten()).toEqual([0xa0000]);

    const k = new InstallJournal(store);
    await k.begin([[0xc0000, img(3)]], 2); // another build, the other stub: replaced, the sector carried over
    expect(k.partWritten()).toEqual([0xa0000]);
    expect(k.state?.stub).toBe(2);

    await k.note({ sector: 0xa0000, base: 9, target: 10, state: "erasing" });
    await k.note({ sector: 0xa0000, base: 9, target: 10, state: "written" });
    expect(k.partWritten()).toEqual([]); // verified: the carried entry is settled too

    await k.note({ sector: 0xc0000, base: 1, target: 2, state: "erasing" });
    await k.finish();
    const l = new InstallJournal(store);
    await l.begin([[0xe0000, img(4)]], 1); // a finished journal carries nothing over
    expect(l.partWritten()).toEqual([]);
  });

  it("carries on the same build and stub as it was", async () => {
    const store = new MemoryStore("unit");
    const j = new InstallJournal(store);
    const sectors: [number, Uint8Array][] = [[0xa0000, img(1)]];
    await j.begin(sectors, 1);
    await j.note({ sector: 0xa0000, base: 7, target: 8, state: "erasing" });
    const again = await new InstallJournal(store).begin(sectors, 1);
    expect(again.sectors.filter((x) => x.state === "erasing").map((x) => x.sector)).toEqual([0xa0000]);
  });
});
