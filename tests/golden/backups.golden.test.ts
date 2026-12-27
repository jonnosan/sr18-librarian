/**
 * A backup is the only way back after a write, and takes eight hours. The live page and the one at /next/ share the
 * browser's files, so each must open, check, go on with and export what the other made, and neither may spoil it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTimers } from "jtx-panel-kit/core/timer";
import { BANK_BYTES, DumpReader, NUM_BANKS, SUMS, binName, dumpStatus, partName, type DumpStore } from "../../src/rom/dumpstore";
import { DumpPaused, dumpRom } from "../../src/rom/dumprom";
import { openStores, letGoOf } from "../../src/rom/files";
import { OpfsStore, OpfsStores } from "../../src/rom/opfs";
import { safetyCopy, sumsText } from "../../src/rom/sums";
import { dumpTar, exportToDirectory, fromTar, importDump } from "../../src/rom/transfer";
import { InstallJournal } from "../../src/write/journal";
import { keepDump, savedDumps } from "../../src/jobs/usermemory";
import { changesLeft } from "../../src/jobs/channels";
import { markSoundsChanged, soundsChangedAt } from "../../src/jobs/marks";
import { demoRom } from "../../src/demo";
import { SimSR18 } from "../../src/sim/sim";
import { driver } from "../helpers";
import { OLD, old } from "./old";
import { fakeBrowserFiles, fakeStorage } from "./files";

const LABEL = "My SR-18";
let files: ReturnType<typeof fakeBrowserFiles>, small: Map<string, string>;
beforeEach(async () => {
  vi.resetModules(); // each page starts its own worker
  resetTimers(() => null);
  small = fakeStorage();
});
afterEach(() => files.end());

const rom = () => {
  const r = new Uint8Array(3 * BANK_BYTES).fill(0xff);
  r.set(demoRom());
  for (let i = BANK_BYTES; i < r.length; i += 977) r[i] = i & 0xff;
  return r;
};
const ROM = rom();
const unit = () => {
  const sim = new SimSR18({ strict: false });
  sim.writeNor(0, ROM);
  return sim;
};
/** The banks after the first three, which hold nothing. */
async function theRest(s: DumpStore) {
  for (let b = 3; b < NUM_BANKS; b++) await s.put(binName(b), new Uint8Array(BANK_BYTES).fill(0xff));
}
const same = (a: Uint8Array | undefined, b: Uint8Array) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);
const bank = (b: number) => (b < 3 ? ROM.slice(b * BANK_BYTES, (b + 1) * BANK_BYTES) : new Uint8Array(BANK_BYTES).fill(0xff));
const join = (parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

interface Page {
  stores: { labels(): Promise<string[]>; open(l: string): DumpStore };
  dump(s: DumpStore, stopAfter: number): Promise<"paused" | "done">;
  letGo(s: DumpStore): Promise<void>;
  tar(s: DumpStore): Promise<Uint8Array[]>;
  take(tar: Uint8Array, s: DumpStore): Promise<{ ok: boolean; why?: string }>;
  whole(s: DumpStore): Promise<boolean>;
}
async function newPage(): Promise<Page> {
  const run = async (s: DumpStore, stopAfter: number) => {
    let n = 0;
    try {
      await dumpRom(driver(unit()), s, { shouldStop: () => n >= stopAfter, progress: (p) => void (p.event.kind === "piece" && n++) });
      return "done" as const;
    } catch (e) {
      if (e instanceof DumpPaused) return "paused" as const;
      throw e;
    }
  };
  return {
    stores: new OpfsStores(), dump: run, letGo: letGoOf, tar: (s) => dumpTar(s, 0), whole: async (s) => (await safetyCopy(s)).ok,
    take: async (t, s) => { const f = fromTar(t); return f.ok ? importDump(f.files, s) : f; },
  };
}
async function oldPage(): Promise<Page> {
  const { OpfsStores: S, OpfsStore: O } = await old("rom/opfs.ts"), { dumpRom: dump, DumpPaused: Paused } = await old("rom/dumprom.ts"), t = await old("rom/transfer.ts"), { safetyCopy: safe } = await old("rom/sums.ts");
  const { SR18 } = await old("core/monitor.ts"), { SimSR18: Sim } = await old("sim/sim.ts");
  (await old("core/timer.ts")).resetTimers(() => null);
  return {
    stores: new S(),
    dump: async (s, stopAfter) => {
      let n = 0;
      const sim = new Sim({ strict: false });
      sim.writeNor(0, ROM);
      try {
        await dump(new SR18(sim), s, { shouldStop: () => n >= stopAfter, progress: (p: { event: { kind: string } }) => void (p.event.kind === "piece" && n++) });
        return "done";
      } catch (e) {
        if (e instanceof Paused) return "paused";
        throw e;
      }
    },
    letGo: async (s) => { if (s instanceof O) await (s as unknown as OpfsStore).release(); },
    tar: (s) => t.dumpTar(s, 0),
    take: async (bytes, s) => { const f = t.fromTar(bytes); return f.ok ? t.importDump(f.files, s) : f; },
    whole: async (s) => (await safe(s)).ok,
  };
}

describe.skipIf(!OLD)("backups of the old page and of the new", () => {
  for (const canMove of [true, false])
    for (const [from, to] of [["old", "new"], ["new", "old"]] as const)
      it(`begun by the ${from} page, finished, checked and exported by the ${to} one${canMove ? "" : " (a browser that can't rename)"}`, async () => {
        files = fakeBrowserFiles(canMove);
        const first = await (from === "old" ? oldPage() : newPage()), second = await (to === "old" ? oldPage() : newPage());
        const s = first.stores.open(LABEL);
        await theRest(s);
        // bank 0 whole, and bank 1 as far as into its second sector
        expect(await first.dump(s, 64 + 11)).toBe("paused");
        await first.letGo(s);
        const there = files.root.all();
        expect([...there.keys()].filter((k) => !/bank_(0[3-9]|[12]\d|3\d)/.test(k)).sort()).toEqual([`sr18-rom/${LABEL}/bank_00.bin`, `sr18-rom/${LABEL}/bank_01.part`]);
        expect(there.get(`sr18-rom/${LABEL}/bank_01.part`)?.length).toBe(11 * 0x4000);

        // the other page finds it, sees how far it is, and goes on from there
        expect(await second.stores.labels()).toEqual([LABEL]);
        const t = second.stores.open(LABEL), st = await dumpStatus(t);
        expect([st.done, st.banks[1], st.sums]).toEqual([30, { bank: 1, state: "part", bytes: 11 * 0x4000 }, false]);
        expect(await second.whole(t)).toBe(false); // not taken for a whole one
        expect(await second.dump(t, Infinity)).toBe("done");
        await second.letGo(t);
        const all = files.root.all();
        for (let b = 0; b < NUM_BANKS; b++) expect(same(all.get(`sr18-rom/${LABEL}/${binName(b)}`), bank(b)), `bank ${b}`).toBe(true);
        expect(all.has(`sr18-rom/${LABEL}/${partName(1)}`)).toBe(false);
        expect(new TextDecoder().decode(all.get(`sr18-rom/${LABEL}/${SUMS}`))).toBe(await sumsText(t));

        // both take it for whole, and give the same file for it, which the other one takes back
        expect([await first.whole(s), await second.whole(t)]).toEqual([true, true]);
        const x = join(await first.tar(s)), y = join(await second.tar(t));
        expect(same(x, y)).toBe(true);
        const other = first.stores.open("Another one");
        expect(await first.take(y, other)).toMatchObject({ ok: true });
        expect(await first.whole(other)).toBe(true);
        await first.letGo(other);

        // one changed bit: neither takes it for right any more
        const f = files.root.all().get(`sr18-rom/${LABEL}/${binName(2)}`)!;
        f[12345] = f[12345]! ^ 1;
        expect([await first.whole(s), await second.whole(t)]).toEqual([false, false]);
      }, 60_000);

  it("a sector that was cut off, or changed in the browser, is read again and not kept", async () => {
    files = fakeBrowserFiles();
    const was = await oldPage(), now = await newPage(), s = was.stores.open(LABEL);
    await theRest(s);
    await s.put(binName(0), bank(0));
    await s.put(binName(2), bank(2));
    expect(await was.dump(s, 9)).toBe("paused");
    await was.letGo(s);
    const part = files.root.all().get(`sr18-rom/${LABEL}/${partName(1)}`)!;
    part[5] = part[5]! ^ 0x40; // in the first sector, which the unit's hash is asked for again before going on
    const t = now.stores.open(LABEL);
    expect(await now.dump(t, Infinity)).toBe("done");
    expect(same(await t.read(binName(1)), bank(1))).toBe(true);
    expect(await now.whole(t)).toBe(true);
  }, 60_000);

  it("while one page writes a backup, the other can't take the files from under it", async () => {
    files = fakeBrowserFiles();
    const was = await oldPage(), now = await newPage(), s = was.stores.open(LABEL), t = now.stores.open(LABEL);
    expect(await was.dump(s, 3)).toBe("paused"); // and not let go
    await expect(now.dump(t, 3)).rejects.toThrow(/open/);
    expect(files.root.all().get(`sr18-rom/${LABEL}/${partName(0)}`)?.length).toBe(3 * 0x4000);
    await was.letGo(s);
    expect(await now.dump(t, 3)).toBe("paused");
    await now.letGo(t);
  }, 30_000);

  it("what else lies beside it: the journals, the saved patterns and songs; and the small marks", async () => {
    files = fakeBrowserFiles();
    const was = await oldPage(), now = await newPage(), s = was.stores.open(LABEL), t = now.stores.open(LABEL);
    const { InstallJournal: J } = await old("write/journal.ts");
    const j = new J(s);
    await j.begin([[0x80000, new Uint8Array(0x20000).fill(1)]], 1);
    await j.note({ sector: 0x80000, base: 1, target: j.state.sectors[0].target, state: "erasing" });
    await was.letGo(s);
    const mine = new InstallJournal(t);
    expect((await mine.load())?.build).toBe(j.state.build);
    expect(mine.partWritten()).toEqual([0x80000]);
    const d = { messages: [Uint8Array.of(0xf0, 0xf7)], versions: [], packets: 0, badPackets: 0, endCount: 0, complete: true, at: new Date(2026, 11, 28, 9, 5) };
    const p = { stores: new OpfsStores(), label: LABEL };
    expect(await keepDump(p, d)).toBe(true);
    expect(await savedDumps(p)).toEqual(["sr18-user-memory-20261228-0905.syx"]);
    expect((await s.list()).filter((n) => /^sr18-user-memory-.*\.syx$/.test(n))).toEqual(["sr18-user-memory-20261228-0905.syx"]); // the old page's own list of them

    const marks = await old("ui/romMarks.ts"), conn = { kind: "midi" };
    marks.markSoundsChanged(conn, LABEL);
    expect(soundsChangedAt({ label: LABEL })).toBe(marks.soundsChangedAt(conn, LABEL));
    markSoundsChanged({ label: "Other" });
    expect(marks.soundsChangedAt(conn, "Other")).toBe(soundsChangedAt({ label: "Other" }));
    markSoundsChanged({ label: "Other" }, false);
    expect(marks.soundsChangedAt(conn, "Other")).toBeNull();
    small.set("sr18-channel-changes", JSON.stringify({ Interface: 3 })); // as the old page keeps it
    expect(changesLeft({ driver: { pokesSinceCall: 0 } } as never, "Interface")).toBe(2);
    expect([...small.keys()].sort()).toEqual(["sr18-channel-changes", `sr18-librarian:sounds-changed:${LABEL}`]);
  });

  it("the folder that is exported, and a browser that keeps nothing", async () => {
    files = fakeBrowserFiles();
    const now = await newPage(), t = now.stores.open(LABEL);
    for (let b = 0; b < NUM_BANKS; b++) await t.put(binName(b), bank(b));
    await t.put(SUMS, new TextEncoder().encode(await sumsText(t)));
    const got = new Map<string, Uint8Array>();
    const folder = { name: "sr18-rom-My-SR-18", getFileHandle: async (n: string) => ({ createWritable: async () => ({ write: async (d: Uint8Array) => void got.set(n, Uint8Array.from(d)), close: async () => undefined }) }) };
    expect(await exportToDirectory(t, { getDirectoryHandle: async () => folder } as never)).toBe("sr18-rom-My-SR-18");
    expect(got.size).toBe(33);
    const { read } = await DumpReader.open(t);
    expect(same(await read(BANK_BYTES - 16, 32), ROM.slice(BANK_BYTES - 16, BANK_BYTES + 16))).toBe(true);
    expect((await openStores()).kind).toBe("opfs");
    Object.defineProperty(navigator, "storage", { value: {}, configurable: true });
    expect((await openStores()).kind).toBe("memory");
  }, 30_000);
});
