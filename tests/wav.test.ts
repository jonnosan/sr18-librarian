/** vectors/wav.json: jtx-remote's smpl_chunk and wav_bytes, byte for byte. */
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import { pyRound, smplChunk, wavBytes } from "../src/formats/wav";
import { vector } from "./helpers";

const v = vector("wav.json");

describe("WAV bytes match jtx-remote (vectors/wav.json)", () => {
  for (const c of v.smpl) {
    it(`smpl ${c.rate} Hz root ${c.root}${c.loop ? " loop" : ""}`, () => {
      expect(toHex(smplChunk(c.rate, c.root, c.fraction, c.loop))).toBe(c.out);
    });
  }
  v.wav.forEach((c: any, i: number) => {
    it(`wav case ${i}: ${c.rate} Hz ${c.channels}ch ${c.bits}-bit${c.pad ? " pad" : ""}${c.smpl ? " smpl" : ""}`, () => {
      const smpl = c.smpl ? smplChunk(c.smpl[0], c.smpl[1], c.smpl[2], c.smpl[3]) : null;
      expect(toHex(wavBytes(fromHex(c.data), c.rate, c.channels, c.bits, { pad: c.pad, smpl }))).toBe(c.out);
    });
  });
  it("pyRound: halves to even", () => {
    expect([0.5, 1.5, 2.5, 2.4, 2.6, 12.5].map(pyRound)).toEqual([0, 2, 2, 2, 3, 12]);
  });
});
