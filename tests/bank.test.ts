/**
 * vectors/bank.json: jtx-remote's bank builder (sr18_bank) on a synthetic sound ROM and synthetic WAVs: every output
 * file (slots.tsv, keymaps_nor.tsv, restore.syx, bank.json, bank.txt, the renamed WAVs), the summary lines, the
 * plan install reads back from it, and every refusal, byte for byte; and its pieces (fit, zone, descriptor).
 */
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import { descriptor, FIXED_PITCH_BYTE, zone } from "../src/formats/keymap";
import { BankError, PADS, buildBank, padsFromFiles, type PadSource } from "../src/plan/bank";
import { MIN_PER_SECTOR, fit } from "../src/plan/slots";
import { WriteError } from "../src/write/stub";
import { vector } from "./helpers";
import { bankDump, bankRom, sha } from "./writer-helpers";

const v = vector("bank.json");

function setFiles(name: string): Map<string, Uint8Array> {
  return new Map(Object.entries(v.wav_sets[name] as Record<string, string>).map(([k, h]) => [k, fromHex(h)]));
}

describe("the bank builder matches jtx-remote (vectors/bank.json)", () => {
  it("the synthetic ROM and the constants", () => {
    expect(sha(bankRom())).toBe(v.rom_sha256);
    expect(FIXED_PITCH_BYTE).toBe(v.fixed_pitch_byte);
    expect(PADS).toBe(v.pads);
    expect([...MIN_PER_SECTOR]).toEqual(v.min_per_sector);
  });

  it("fit", () => {
    for (const c of v.fit) {
      const r = fit(c.need, c.slots.map(([id, length, s]: [string, number, number[]]) => ({ id, length, sectors: new Set(s) })), c.keep);
      expect(r.placed.map((p) => [p.file, p.bytes, p.id, p.length])).toEqual(c.placed);
      expect(r.short).toEqual(c.short);
      expect([...r.touched].sort((a, b) => a - b)).toEqual(c.touched);
    }
  });

  it("zone and descriptor", () => {
    for (const z of v.zone) expect(toHex(zone(z.sid, ...(z.args as [])))).toBe(z.out);
    for (const c of v.descriptor) expect(toHex(descriptor(c.zones.map(fromHex), fromHex(c.factory)))).toBe(c.out);
  });

  for (const c of v.cases) {
    it(c.name, async () => {
      const dump = await bankDump();
      let pads: Map<number, PadSource>;
      try {
        if (c.pads && c.set === null) {
          pads = new Map(Object.entries(c.pads as Record<string, string>).map(([k, src]) => {
            const [set, file] = src.split("/") as [string, string];
            return [Number(k), { source: src, bytes: fromHex(v.wav_sets[set][file]) }];
          }));
        } else if (c.set === null) pads = new Map();
        else pads = padsFromFiles(c.set, setFiles(c.set));
        if (c.pads) expect(Object.fromEntries([...pads].map(([k, p]) => [String(k), p.source]))).toEqual(c.pads);
        const kw = c.kw;
        const b = await buildBank(dump.read, pads, {
          kit: kw.kit, name: kw.name, keepSounds: kw.keep_sounds, pattern: kw.pattern,
          override: kw.override ? new Map(Object.entries(kw.override).map(([k, x]) => [Number(k), x as string])) : undefined,
        }, `out_${c.name}`);
        expect(c.error).toBeUndefined();
        expect(b.lines).toEqual(c.lines);
        const files: Record<string, unknown> = {};
        const dec = new TextDecoder();
        for (const name of [...b.files.keys()].sort()) {
          const f = b.files.get(name) as Uint8Array;
          files[name] = /\.(tsv|json|txt)$/.test(name) ? dec.decode(f) : { sha256: sha(f), len: f.length };
        }
        expect(files).toEqual(c.files);
        expect(toHex(b.files.get("restore.syx") as Uint8Array)).toBe(c.restore_syx);
      } catch (e) {
        if (!(e instanceof BankError) || c.error === undefined) throw e;
        expect(e.message).toBe(c.error);
      }
    });
  }

  it("a pad's WAV that is not 16-bit is refused with the Python's words", async () => {
    const dump = await bankDump();
    const eight = fromHex(vector("wav_in.json").find((x: any) => x.name === "eight_bit").in);
    await expect(buildBank(dump.read, new Map([[1, { source: "w/x.wav", bytes: eight }]]))).rejects.toThrow(new WriteError("w/x.wav: must be 16-bit"));
  });
});
