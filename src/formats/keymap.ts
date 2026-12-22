/**
 * A sound's keymap (its 292-byte MSAMPTBL descriptor: 16 zones of 18 bytes, then the sound's own 4 bytes) and the
 * drum-kit pad record, as the bank builder writes them. Port of jtx-remote `songkit/build.py` (`zone`,
 * `descriptor`, `pad`, `EMPTY_ZONE`); vectors/bank.json holds them to the Python.
 *
 * A zone: the sample id (8 bytes), 0, level, 0, 127, lowest key, highest key, 0, 0, root key, 0. Byte 290 of the
 * keymap is 0 for a fixed-pitch sound (the sample plays at its own pitch whatever note the pad sends).
 */
import { SR18FileError, latin1, type Pad } from "./sr18file";

export const DESC = 0x124;
export const FIXED_PITCH_BYTE = 290;
/** As the factory leaves an unused zone. */
export const EMPTY_ZONE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 99, 0, 127, 0, 127, 0, 0, 0x40, 0];

function ascii8(sid: string): number[] {
  const b = Array.from(sid, (c) => {
    const x = c.charCodeAt(0);
    if (x > 0x7f) throw new SR18FileError(`sample id ${JSON.stringify(sid)}: not ASCII`);
    return x;
  });
  return [...b, ...new Array<number>(8).fill(0)].slice(0, 8);
}

export function zone(sid: string, keyLo = 0, keyHi = 127, root = 0x40, level = 99): Uint8Array {
  return Uint8Array.from([...ascii8(sid), 0, level, 0, 127, keyLo, keyHi, 0, 0, root, 0]);
}

/** Up to 16 zones, empty zones after them, then the factory keymap's own last 4 bytes. */
export function descriptor(zones: Uint8Array[], factory: Uint8Array): Uint8Array {
  if (zones.length > 16) throw new SR18FileError(`${zones.length} zones, at most 16`);
  const out = new Uint8Array(DESC);
  zones.forEach((z, i) => out.set(z, i * 18));
  for (let i = zones.length; i < 16; i++) out.set(EMPTY_ZONE, i * 18);
  out.set(factory.subarray(288, DESC), 288);
  return out;
}

/** A pad playing `sound`: level, main out, centre pan, no EQ or send, `assign`, no tune, filter and decay 99. */
export function pad(sound: string, level = 99, assign = 1, release: number | null = null): Pad {
  const name = latin1(sound);
  const p: Pad = {
    sound: name.length >= 8 ? name : [...name, ...new Array<number>(8 - name.length).fill(0)],
    level, aux: 0, pan: 50, eq: 0, fx: 0, assign, tune: 0, filter: 99, decay: 99,
  };
  if (release !== null) {
    p.attack = 0;
    p.release = release;
  }
  return p;
}
