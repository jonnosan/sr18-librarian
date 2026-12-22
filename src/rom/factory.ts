/**
 * Known factory sound ROMs, as sector hashes: what `checkFactory` (src/write/install.ts) compares the unit's own hash
 * of each sound-ROM sector with, so the check needs no ROM backup. Port of jtx-remote `sr18_factory`.
 *
 * Why: stock 1.02 has no monitor, so after going back to it the sound ROM can no longer be checked or rewritten over
 * MIDI. The page checks it is factory before it offers the stock send.
 *
 * The one set known is SOUNDROM V1.06d, from one unit's dump. Other sound-ROM versions are untested, and banks can
 * differ between units: another version shows up as "unknown" (most sectors differ). Then the unit's own complete
 * backup, if this browser has one, is the set to compare with (`tableFromDump`).
 */
import { hash16 } from "../write/hash";
import { NOR_END, SECTOR, SOUNDROM_LO } from "../write/stub";
import type { Reader } from "./soundrom";
import { V106D_HASHES, V106D_NAME, V106D_PROVENANCE, V106D_SHA256 } from "./factory-v106d";

export interface FactorySet {
  name: string;
  provenance: string;
  /** SHA-256 of the whole dump the hashes came from (32 banks in order); "" when made from something else. */
  sha256: string;
  /** hash16 of the sector at SOUNDROM_LO + k * SECTOR, up to NOR_END. */
  hashes: readonly number[];
}

export const SOUNDROM_V106D: FactorySet = { name: V106D_NAME, provenance: V106D_PROVENANCE, sha256: V106D_SHA256, hashes: V106D_HASHES };

/** hash16 of each sound-ROM sector from SOUNDROM_LO up to `end`, through `read`. */
export async function hashesOf(read: Reader, end = NOR_END): Promise<number[]> {
  const out: number[] = [];
  for (let s = SOUNDROM_LO; s < end; s += SECTOR) out.push(hash16(await read(s, SECTOR)));
  return out;
}

/** A set from a NOR image in memory (from 0; past its end reads as erased): the Demo unit's and the tests'. */
export function tableFromImage(img: Uint8Array, name: string, end = NOR_END): FactorySet {
  const hashes: number[] = [];
  let erased: number | null = null;
  for (let s = SOUNDROM_LO; s < end; s += SECTOR) {
    if (s >= img.length) hashes.push((erased ??= hash16(new Uint8Array(SECTOR).fill(0xff))));
    else {
      const b = new Uint8Array(SECTOR).fill(0xff);
      b.set(img.subarray(s, Math.min(s + SECTOR, img.length)));
      hashes.push(hash16(b));
    }
  }
  return { name, provenance: `${name} (made from an image in memory)`, sha256: "", hashes };
}

/** A set from a complete ROM backup (the caller has checked it with `safetyCopy`). */
export async function tableFromDump(read: Reader, name = "this unit's own backup", end = NOR_END): Promise<FactorySet> {
  return { name, provenance: `${name} (in this browser)`, sha256: "", hashes: await hashesOf(read, end) };
}
