/**
 * The M4 write engine end to end, against the simulated unit: a synthetic dump -> a bank plan from synthetic WAVs ->
 * install (both stubs, journalled) -> restore -> power-cycle -> the unit's sound ROM decodes with the new samples in
 * the host sounds and the Drum Set in its user memory. Also: the sample cache (new samples heard only after a power
 * cycle), the old stub's bank-latch hazard against the new stub, and the journal after a stop.
 */
import { describe, expect, it } from "vitest";
import { wavBytes } from "../src/formats/wav";
import { KIT, PATTERN, Pattern, Program, fileKey, padName } from "../src/formats/sr18file";
import { buildBank, type PadSource } from "../src/plan/bank";
import { impact } from "../src/plan/impact";
import { MemoryStore } from "../src/rom/dumpstore";
import { SoundRom, sampleUsers } from "../src/rom/soundrom";
import { InstallJournal } from "../src/write/journal";
import { install, uploadSet } from "../src/write/install";
import { restore } from "../src/write/restore";
import { WriteStopped } from "../src/write/sector";
import { OP_ERASE, V1, V2, WriteError } from "../src/write/stub";
import { bankDump, bankRom, unit } from "./writer-helpers";

function wav(frames: number, rate = 22050, ch = 1, seed = 0): Uint8Array {
  const pcm = new Uint8Array(2 * ch * frames);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i * 7 + frames + seed) & 0xff;
  return wavBytes(pcm, rate, ch, 16);
}

const PADS: [number, PadSource][] = [
  [1, { source: "in/clap.wav", bytes: wav(900) }],
  [2, { source: "in/hat.wav", bytes: wav(100, 22050, 1, 5) }],
  [13, { source: "in/vox.wav", bytes: wav(4000, 44100) }],
];

const NOR_END = 0x100000;

async function built() {
  const img = bankRom();
  const dump = await bankDump(img);
  const b = await buildBank(dump.read, new Map(PADS), { kit: 9, name: "demo" });
  return { img, dump, b };
}

describe("a build made before stereo was refused at planning", () => {
  it("install refuses its stereo sample before anything is sent (a unit played one at half pitch)", async () => {
    const { dump, b } = await built();
    const files = new Map(b.files);
    const name = [...files.keys()].find((k) => k.endsWith("clap.wav")) as string;
    files.set(name, wav(450, 22050, 2)); // the same bytes as the mono 900 frames: only the channel count differs
    const { planInstall } = await import("../src/write/install");
    await expect(planInstall(dump.read, uploadSet("old", files))).rejects.toThrow("2 channels");
  });
});

describe("the write engine end to end on the Demo unit", () => {
  for (const stub of [V1, V2]) {
    it(`plan -> install (v${stub.version}) -> restore -> power-cycle: the new samples and the Drum Set`, async () => {
      const { img, dump, b } = await built();
      const { sim, d } = unit(img);
      const store = new MemoryStore("journal");
      const journal = new InstallJournal(store);
      const up = uploadSet("demo", b.files);
      const plan = (await import("../src/write/install")).planInstall;
      await journal.begin((await plan(dump.read, up)).sectors, stub.version);
      await install(d, dump.read, up, { stub, norEnd: NOR_END, journal: journal.note, clock: () => sim.clock.t });
      await journal.finish();
      expect(journal.state?.sectors.every((s) => s.state === "written")).toBe(true);
      expect(journal.partWritten()).toEqual([]);

      // before a power cycle the unit still plays the factory samples
      const factory = new SoundRom(dump.read);
      const fs = new Map((await factory.samples()).map((s) => [s.id, s]));
      for (const p of b.plan.pads) {
        const at = fs.get(p.slot)!;
        expect(await sim.heard(at.flash, at.length)).toEqual(await dump.read(at.flash, at.length));
        expect(sim.nor.read(at.flash, at.length)).not.toEqual(await dump.read(at.flash, at.length));
      }
      expect(sim.nor.changedSincePowerOn()).toEqual([...b.plan.sectors].sort((x, y) => x - y));

      await restore(d, b.files.get("restore.syx") as Uint8Array, { clock: () => sim.clock.t });
      expect(sim.userFiles().size).toBe(0); // not mounted yet
      sim.powerCycle();

      const rom = new SoundRom(sim.heard);
      const sounds = new Map((await rom.sounds()).map((s) => [s.name, s.sampleIds]));
      const samples = new Map((await rom.samples()).map((s) => [s.id, s]));
      for (const p of b.plan.pads) {
        expect(sounds.get(p.host)).toEqual([p.slot]);
        const [s, pcm] = await rom.samplePcm(samples.get(p.slot)!);
        expect([s.rate, s.channels, s.nsamples]).toEqual([p.rate, p.channels, p.frames]);
        const src = PADS.find(([n]) => n === p.pad)![1].bytes;
        expect(pcm).toEqual(src.subarray(44));
      }
      expect(sounds.get(b.plan.filler)).toEqual(new Map((await new SoundRom(dump.read).sounds()).map((s) => [s.name, s.sampleIds])).get(b.plan.filler));

      const files = sim.userFiles();
      const kit = Program.read(files.get(fileKey(KIT, 9))!);
      expect(kit.name).toBe("DEMO");
      const host = new Map(b.plan.pads.map((p) => [p.pad, p.host]));
      kit.pads.forEach((pd, i) => {
        expect(padName(pd)).toBe(host.get(i + 1) ?? b.plan.filler);
        expect(pd.level).toBe(host.has(i + 1) ? 99 : 0);
      });
      expect(Pattern.read(files.get(fileKey(PATTERN, 9))!).kit).toBe(9);
      expect(sim.violations).toEqual([]);
    });
  }

  it("the impact view lists the slots' users and the plan's changes", async () => {
    const { dump, b } = await built();
    const im = impact(b.plan, await sampleUsers(new SoundRom(dump.read)));
    expect(im.pads[0]!.bytes).toBeGreaterThanOrEqual(im.pads[1]!.bytes);
    expect(im.pads.every((p) => p.usedBy.length >= 1)).toBe(true);
    expect(im.sectors).toBe(b.plan.sectors.length);
    expect(im.minutes).toEqual([2 * im.sectors, 3 * im.sectors]);
  });

  it("a note between the latch and the call moves the old stub's erase to another bank; the new stub is not moved", async () => {
    const { img, dump, b } = await built();
    for (const stub of [V1, V2]) {
      const { sim, d } = unit(img, { noteBeforeOps: [[OP_ERASE, 0]] });
      const run = install(d, dump.read, uploadSet("demo", b.files), { stub, norEnd: NOR_END, clock: () => sim.clock.t });
      if (stub === V1) await expect(run).rejects.toThrow(/VERIFY FAILED/);
      else await run;
    }
  });

  it("a stop mid-install leaves a journal that names the part-written sector; running it again finishes", async () => {
    const { img, dump, b } = await built();
    const { sim, d } = unit(img);
    const store = new MemoryStore("journal");
    const journal = new InstallJournal(store);
    const up = uploadSet("demo", b.files);
    const { planInstall } = await import("../src/write/install");
    const sectors = (await planInstall(dump.read, up)).sectors;
    await journal.begin(sectors, 2);
    let pieces = 0;
    const opts = { stub: V2, norEnd: NOR_END, journal: journal.note, clock: () => sim.clock.t };
    await expect(install(d, dump.read, up, { ...opts, shouldStop: () => ++pieces > 1 })).rejects.toBeInstanceOf(WriteStopped);
    const again = new InstallJournal(store);
    await again.load();
    expect(again.partWritten()).toEqual([sectors[0]![0]]);
    await again.begin(sectors, 2); // the same build and stub: carried on
    expect(again.partWritten()).toEqual([sectors[0]![0]]);
    await install(d, dump.read, up, { ...opts, journal: again.note });
    expect(again.partWritten()).toEqual([]);
    await expect(install(d, dump.read, up, { ...opts, stub: V1 })).resolves.toBeUndefined(); // nothing left to write
    expect(sim.violations).toEqual([]);
  });

  it("refuses a dump that is not this unit's (one foreign sector) before writing anything", async () => {
    const { img, dump, b } = await built();
    const { sim, d } = unit(img);
    sim.writeNor(0xe0100, [0]);
    const t0 = sim.nor.read(0, NOR_END);
    await expect(install(d, dump.read, uploadSet("demo", b.files), { norEnd: NOR_END })).rejects.toMatchObject({ name: "ForeignDump", sectors: [0xe0000] });
    expect(sim.nor.read(0, NOR_END)).toEqual(t0);
    expect(WriteError).toBeDefined();
  });
});
