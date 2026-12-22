/**
 * The V2.07 monitor's wire format: `F0 00 00 0E 2D 08 <op> … F7` (the XR20's `F0 47 6E 08 <op> … F7` reaches the
 * same code; replies use the SR-18 header). Numbers are 7-bit, least significant first (addresses 5 bytes,
 * lengths 2); data bytes are nibble pairs, high nibble first.
 *
 * Port of jtx-remote `jtxremote/devices/sr18.py` (v7, from_v7, nibbles, from_nibbles, frame, parse, header_of); the
 * parity vectors in vectors/codec.json hold it to the Python byte for byte.
 */

export const HDR = [0x00, 0x00, 0x0e, 0x2d] as const; // Alesis, product 0x2D (SR-18)
export const XR20_HDR = [0x47, 0x6e] as const; // Akai, product 0x6E (XR20): the parser takes it too
/** Which product's header a message carries (jtx-remote `header_of`). */
export type Product = "sr18" | "xr20";
export const MON_CMD = 0x08;
export const PING = 0x00;
export const PEEK = 0x01;
export const POKE = 0x02;
export const CALL = 0x03;
export const REPLY = 0x40; // reply op = request op | 0x40
export const ERROR = 0x7f;
export const MON_MAX_PEEK = 48;
export const MON_MAX_POKE = 48;
export const PING_TIMEOUT_MS = 500; // a stock unit never answers 0x08

export type Bytes = Uint8Array;

/**
 * `value` as `n` 7-bit bytes, least significant first. Exact for any integer (BigInt inside), including the
 * Python behaviour for values wider than `n` bytes (truncated) and negative values (two's complement).
 */
export function v7(value: number | bigint, n: number): number[] {
  const v = BigInt(value);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Number((v >> BigInt(7 * i)) & 0x7fn));
  return out;
}

/** The inverse of `v7`. Exact up to 7 bytes (49 bits); a 5-byte field can exceed 2^32, as in Python. */
export function fromV7(bs: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < bs.length; i++) v += ((bs[i] as number) & 0x7f) * 2 ** (7 * i);
  return v;
}

/** Each byte as two 7-bit bytes, high nibble first. */
export function nibbles(data: ArrayLike<number>): number[] {
  const out = new Array<number>(data.length * 2);
  for (let i = 0; i < data.length; i++) {
    const b = data[i] as number;
    out[2 * i] = (b >>> 4) & 0x0f;
    out[2 * i + 1] = b & 0x0f;
  }
  return out;
}

/** Nibble pairs (high first) back to bytes; an odd last nibble is dropped. */
export function fromNibbles(payload: ArrayLike<number>): Bytes {
  const n = payload.length - (payload.length % 2);
  const out = new Uint8Array(n / 2);
  for (let i = 0; i < n; i += 2) {
    out[i / 2] = (((payload[i] as number) & 0x0f) << 4) | ((payload[i + 1] as number) & 0x0f);
  }
  return out;
}

/** One monitor message. `product` "xr20" uses the XR20 header `F0 47 6E 08` (the simulator's XR20 replies). */
export function frame(op: number, payload: ArrayLike<number> = [], product: Product = "sr18"): number[] {
  if (product === "xr20") return [0xf0, ...XR20_HDR, MON_CMD, op, ...Array.from(payload), 0xf7];
  return [0xf0, ...HDR, MON_CMD, op, ...Array.from(payload), 0xf7];
}

export interface Parsed {
  op: number;
  payload: number[];
}

/** `{op, payload}` for one of our replies or requests, or null. Accepts the SR-18 and the XR20 headers. */
export function parse(msg: ArrayLike<number>): Parsed | null {
  const m = Array.from(msg);
  if (m.length < 6 || m[0] !== 0xf0 || m[m.length - 1] !== 0xf7) return null;
  if (m.length >= 8 && m[1] === 0x00 && m[2] === 0x00 && m[3] === 0x0e && m[4] === 0x2d && m[5] === MON_CMD) {
    return { op: m[6] as number, payload: m.slice(7, -1) };
  }
  if (m[1] === 0x47 && m[2] === 0x6e && m[3] === MON_CMD) {
    // the XR20 header is two bytes shorter: a ping is 6 bytes, an error reply 7
    return { op: m[4] as number, payload: m.slice(5, -1) };
  }
  return null;
}

/** Which header a monitor message carries: "sr18", "xr20", or null (not one of ours). */
export function headerOf(msg: ArrayLike<number>): Product | null {
  if (parse(msg) === null) return null;
  return msg[1] === 0x47 ? "xr20" : "sr18";
}

export function toHex(b: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += ((b[i] as number) & 0xff).toString(16).padStart(2, "0");
  return s;
}

export function fromHex(s: string): Bytes {
  if (s.length % 2) throw new Error("odd-length hex");
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Little-endian u32 pack, as Python's struct "<I" (wraps to 32 bits). */
export function u32le(v: number): number[] {
  const x = v >>> 0;
  return [x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff];
}

export function readU32le(b: ArrayLike<number>, at = 0): number {
  return (
    ((b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16) | ((b[at + 3] as number) << 24)) >>> 0
  );
}
