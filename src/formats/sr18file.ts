/**
 * The SR-18's whole-memory dump (System Setup page 17, SEND OUT MIDI): a `04` header, one `05` message per
 * occupied 64-byte flash block, then a `06` end carrying the block count. The 70-byte packets are 7-bit packed in
 * groups of eight, the first byte of each group carrying the high bits of the next seven, most significant first.
 *
 * Port of the subset of jtx-remote `jtxremote/formats/sr18file.py` that M1 needs (parity: vectors/sr18file.json).
 * The format was worked out from captures of a unit on V1.02; https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18
 */
export const SYSEX_HEAD = [0xf0, 0x00, 0x00, 0x0e, 0x2d] as const;
export const HEADER = 0x04;
export const DATA = 0x05;
export const END = 0x06;
export const PACKET = 70;
export const BLOCK = 64;
/** The 04 header a V1.02 unit sends: two NUL-terminated version strings (firmware, boot). */
export const HEADER_PAYLOAD = [0x56, 0x31, 0x2e, 0x30, 0x32, 0x00, 0x56, 0x31, 0x2e, 0x30, 0x36, 0x64, 0x0a, 0x00];

export class SR18FileError extends Error {}

/** A SysEx blob -> its F0..F7 messages in order (bytes before an F0 become a message of their own, as in Python). */
export function splitMessages(blob: ArrayLike<number>): Uint8Array[] {
  const out: Uint8Array[] = [];
  let cur: number[] = [];
  for (let i = 0; i < blob.length; i++) {
    const b = blob[i] as number;
    if (b === 0xf0 && cur.length) {
      out.push(Uint8Array.from(cur));
      cur = [];
    }
    cur.push(b);
    if (b === 0xf7) {
      out.push(Uint8Array.from(cur));
      cur = [];
    }
  }
  if (cur.length) out.push(Uint8Array.from(cur));
  return out;
}

export function command(msg: ArrayLike<number>): number | null {
  if (msg.length <= 5) return null;
  for (let i = 0; i < 5; i++) if (msg[i] !== SYSEX_HEAD[i]) return null;
  return msg[5] as number;
}

/** A message's bytes after its 6-byte head, without the trailing F7. */
export function payload(msg: Uint8Array): Uint8Array {
  return msg.length && msg[msg.length - 1] === 0xf7 ? msg.slice(6, -1) : msg.slice(6);
}

export function unpackK1(packed: ArrayLike<number>): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < packed.length; i += 8) {
    const carrier = packed[i] as number;
    for (let j = 0; j < 7 && i + 1 + j < packed.length; j++) {
      out.push(((packed[i + 1 + j] as number) & 0x7f) | (((carrier >> (6 - j)) & 1) << 7));
    }
  }
  return Uint8Array.from(out);
}

export function packK1(data: ArrayLike<number>): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 7) {
    const n = Math.min(7, data.length - i);
    let c = 0;
    for (let j = 0; j < n; j++) c |= (((data[i + j] as number) >> 7) & 1) << (6 - j);
    out.push(c);
    for (let j = 0; j < n; j++) out.push((data[i + j] as number) & 0x7f);
  }
  return Uint8Array.from(out);
}

export function packetOk(data: ArrayLike<number>): boolean {
  if (data.length !== PACKET) return false;
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i] as number;
  return (s & 0xff) === 0xff;
}

export function message(cmd: number, body: ArrayLike<number>): Uint8Array {
  return Uint8Array.from([...SYSEX_HEAD, cmd, ...Array.from(body), 0xf7]);
}

export function packet(seq: number, blockIndex: number, block64: ArrayLike<number>): Uint8Array {
  if (block64.length !== BLOCK) throw new SR18FileError(`a block is ${BLOCK} bytes, got ${block64.length}`);
  const d = new Uint8Array(PACKET);
  d[0] = seq & 0xff;
  d[1] = (seq >> 8) & 0xff;
  d[4] = blockIndex & 0xff;
  d[5] = (blockIndex >> 8) & 0xff;
  d.set(Array.from(block64), 6);
  let s = 0;
  for (const b of d) s += b;
  d[2] = (0xff - s) & 0xff;
  return d;
}

export function restoreMessages(blocks: ArrayLike<number>[]): Uint8Array[] {
  const out = [message(HEADER, HEADER_PAYLOAD)];
  blocks.forEach((b, i) => out.push(message(DATA, packK1(packet(i, i, b)))));
  out.push(message(END, packK1([blocks.length & 0xff, (blocks.length >> 8) & 0xff])));
  return out;
}

export function dumpBlocks(dump: Uint8Array[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const m of dump) {
    if (command(m) === DATA) {
      const d = unpackK1(payload(m));
      if (!packetOk(d)) throw new SR18FileError(`packet ${out.length}: checksum wrong`);
      out.push(d.slice(6));
    }
  }
  return out;
}

export function endCount(msg: Uint8Array): number {
  const d = unpackK1(payload(msg));
  return (d[0] ?? 0) | ((d[1] ?? 0) << 8);
}
