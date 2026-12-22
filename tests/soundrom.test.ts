/**
 * vectors/soundrom.json: jtx-remote's SoundRom, catalogue lines and get-sample WAVs over synthetic sound ROMs read
 * back through a dump folder (one of them over two banks, the second only a .part). The TS buildRom must make the
 * same image from the same spec, and the TS SoundRom, catalogueLines and sampleWav the same answers and bytes.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { toHex } from "../src/core/wire";
import { buildRom, demoRomSpec, type RomSpec } from "../src/rom/buildrom";
import { BANK_BYTES, DumpReader, MemoryStore } from "../src/rom/dumpstore";
import { SoundRom, catalogueLines, fixed2, sampleUsers, sectors, soundKits, type Sample } from "../src/rom/soundrom";
import { sampleWav } from "../src/formats/wav";
import { vector } from "./helpers";

const cases = vector<any[]>("soundrom.json");

function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

async function dumpOf(img: Uint8Array, partFrom?: number): Promise<MemoryStore> {
  const store = new MemoryStore("t");
  const cut = partFrom ?? img.length;
  const bank0 = new Uint8Array(BANK_BYTES).fill(0xff);
  bank0.set(img.subarray(0, Math.min(cut, BANK_BYTES)));
  await store.put("bank_00.bin", bank0);
  if (cut >= BANK_BYTES) await store.put("bank_01.part", img.subarray(BANK_BYTES));
  return store;
}

function plain(s: Sample) {
  return {
    index: s.index,
    id: s.id,
    flash: s.flash,
    length: s.length,
    nsamples: s.nsamples,
    rate: s.rate,
    channels: s.channels,
    loop: s.loop,
    sectors: sectors(s),
  };
}

describe("SoundRom matches jtx-remote (vectors/soundrom.json)", () => {
  for (const c of cases) {
    it(`${c.name}: ${c.about}`, async () => {
      const img = buildRom(c.spec as RomSpec);
      expect(img.length).toBe(c.image_len);
      expect(sha(img)).toBe(c.image_sha256);
      const rom = new SoundRom((await DumpReader.open(await dumpOf(img, c.spec.part_from))).read);
      expect(await rom.counts()).toEqual(c.counts);
      expect((await rom.samples()).map(plain)).toEqual(c.samples);
      expect((await rom.samples(true)).map(plain)).toEqual(c.samples_detail);
      const bare = (await rom.sounds(false)).map((s) => ({ index: s.index, name: s.name, sample_ids: s.sampleIds }));
      expect(bare).toEqual(c.sounds_bare);
      const sounds = await rom.sounds();
      expect(sounds.map((s) => ({ index: s.index, name: s.name, sample_ids: s.sampleIds }))).toEqual(c.sounds);
      expect([...(await rom.kits())]).toEqual(c.kits);
      expect([...(await sampleUsers(rom))]).toEqual(c.users);
      for (const s of await rom.samples()) {
        const [filled, pcm] = await rom.samplePcm(s);
        expect({ sample: plain(filled), pcm: toHex(pcm) }).toEqual(c.sample_pcm[s.id]);
        expect(toHex(sampleWav(filled, pcm))).toBe(c.wav[s.id]);
      }
      for (const cat of c.catalogue) expect(await catalogueLines(rom, cat.flags), cat.flags.join(" ")).toEqual(cat.lines);
    });
  }

  it("fixed2 rounds an exact tie to even, as Python does", () => {
    expect(fixed2(0.125)).toBe("0.12");
    expect(fixed2(0.375)).toBe("0.38");
    expect(fixed2(1.005)).toBe((1.005).toFixed(2));
    expect(fixed2(2.5)).toBe("2.50");
  });
});

describe("the Demo unit's sound ROM", () => {
  it("decodes: 14 samples over three banks, 12 sounds, 6 programs, and every sample's WAV", async () => {
    const img = buildRom(demoRomSpec());
    const store = new MemoryStore("demo");
    for (let b = 0; b * BANK_BYTES < img.length; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(img.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
      await store.put(`bank_0${b}.bin`, bank);
    }
    const rom = new SoundRom((await DumpReader.open(store)).read);
    expect(await rom.counts()).toEqual({ samples: 14, sounds: 12, patterns: 12, songs: 4, programs: 6 });
    const samples = await rom.samples(true);
    expect(samples.every((s) => s.rate === 22050 && s.channels === 1)).toBe(true);
    expect(samples.some((s) => s.flash < BANK_BYTES && s.flash + s.length > BANK_BYTES)).toBe(true);
    const users = await sampleUsers(rom);
    expect(users.get("de000001")).toEqual(["DemoKik1", "DemoKik2"]);
    const kits = await rom.kits();
    expect(soundKits(kits).get("DemoHat")).toEqual(["drum:DemoKit1", "drum:DemoKit2", "drum:DemoKit3"]);
    for (const s of samples) {
      const [f, pcm] = await rom.samplePcm(s);
      const wav = sampleWav(f, pcm);
      expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe("RIFF");
      expect(pcm.length).toBe((f.nsamples as number) * 2);
    }
    expect(toHex(buildRom(demoRomSpec()))).toBe(toHex(img)); // deterministic
  });
});
