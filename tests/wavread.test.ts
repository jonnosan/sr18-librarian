/** vectors/wav_in.json: jtx-remote's sample_blob (Python's `wave` module) on WAV variants, byte for byte. */
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import { WavError, sampleBlob, wavInfo } from "../src/formats/wavread";
import { WriteError } from "../src/write/stub";
import { vector } from "./helpers";

describe("sampleBlob matches jtx-remote (vectors/wav_in.json)", () => {
  for (const c of vector<any[]>("wav_in.json")) {
    it(c.name, () => {
      const f = fromHex(c.in);
      const max = c.max_len ?? 2 ** 30;
      if (c.error === undefined) {
        expect(toHex(sampleBlob("WAV", f, max))).toBe(c.blob);
        expect(wavInfo(f)).toEqual(c.info);
      } else if (c.error === "WriteError") {
        expect(() => sampleBlob("WAV", f, max)).toThrow(new WriteError(c.message));
      } else {
        expect(() => sampleBlob("WAV", f, max)).toThrow(WavError);
      }
    });
  }
});
