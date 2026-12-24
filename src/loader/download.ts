/**
 * The SR-18 boot loader's download format, and the paced stream to a unit in Download Ready (hold REC at power-on).
 * Port of jtx-remote `jtxremote/devices/sr18_download.py`: the same bytes, the same checks, the same pacing.
 *
 * One SysEx per block: `F0 00 00 0E 2D 03`, the raw block packed MSB first, 7 bits a wire byte, then `F7`. A raw
 * block is its image bytes (192 in a standard block), the load address (u32 LE), 5 zero bytes, 0x05, and the XOR
 * of every byte before it (the full 8 bits). The loader sends nothing back. It hangs on a bad block ("download
 * csum!") until a power cycle. It programs each block in 32-byte pages from its load address, and erases the 128 KB
 * sector first (synchronously) when a page's address sits on a 128 KB boundary. During that erase its 2,047-byte
 * receive ring keeps filling with no flow control: an erase longer than about 0.65-1 s at the line rate drops bytes
 * and it hangs at "Csum!", so the sender waits ERASE_WAIT after every block that holds such a page. Its erase poll
 * judges the first status read, so rarely it takes an erase for failed, skips the rest of that block and carries on
 * (the screen flashes "Failed" for about 100 ms), leaving 0xFF where the block was (seen on a unit, 25 Dec 2026;
 * another whole send fixed it). Never resend part of an update: its first sector-start block erases the sector.
 *
 * A recovery rewrites one 128 KB sound-ROM sector from a ROM backup: 683 standard blocks, the last overlapping its
 * neighbour so that it ends on the sector boundary (rewriting the same bytes is harmless on NOR).
 */
import { pacedSend, type TimedOutput } from "../core/port";
import { readU32le, u32le } from "../core/wire";

export const HEADER = [0x00, 0x00, 0x0e, 0x2d, 0x03] as const; // Alesis + the LD32 updater's format id
export const BLOCK = 192; // image bytes per block (the stock update's size; never more)
export const TRAILER = 11; // after a block's image bytes: address u32 LE, 5 zero, 0x05, XOR
export const SECTOR = 0x20000; // the 128 KB NOR sector the loader erases
export const SOUND_ROM_AT = 0x80000; // below: the boot loader (0-0x20000) and the app
export const MIDI_BAUD = 31250;
export const LINE_MARGIN = 1.3; // pacing: each message's line time x this ...
export const MSG_GAP = 0.015; // ... plus this many seconds
export const ERASE_WAIT = 4.0; // seconds after a block that erases a sector (a recovery's first; an update's sector starts)
export const PAGE = 32; // the loader programs each block in 32-byte pages from its load address
/** Messages scheduled at most this far ahead (ms), so a cancel takes effect within it. */
export const AHEAD_MS = 1000;

/** What Python raises as ValueError here: the file or the request is refused. */
export class DownloadError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "DownloadError";
  }
}

function hex(n: number): string {
  return "0x" + n.toString(16);
}

/** MSB-first continuous 7-bit packing; a raw block must pack with no bits left over. */
export function packBits(data: ArrayLike<number>): number[] {
  const out: number[] = [];
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < data.length; i++) {
    acc = ((acc << 8) | ((data[i] as number) & 0xff)) & 0x7fff; // at most 14 bits are ever pending
    nbits += 8;
    while (nbits >= 7) {
      nbits -= 7;
      out.push((acc >> nbits) & 0x7f);
    }
  }
  if (nbits) throw new DownloadError("block does not pack to a whole number of 7-bit bytes");
  return out;
}

/** The wire payload back to raw bytes (bits left after the last whole byte are dropped). */
export function unpackBits(payload: ArrayLike<number>): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < payload.length; i++) {
    acc = ((acc << 7) | ((payload[i] as number) & 0x7f)) & 0x7fff;
    nbits += 7;
    while (nbits >= 8) {
      nbits -= 8;
      out.push((acc >> nbits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** The full 8-bit XOR of every byte (not masked to 7 bits: that would make the loader hang on csum). */
export function xor(data: ArrayLike<number>, end = data.length): number {
  let x = 0;
  for (let i = 0; i < end; i++) x ^= data[i] as number;
  return x & 0xff;
}

function encodeBlock(addr: number, data: Uint8Array): number[] {
  if (data.length !== BLOCK) throw new DownloadError(`block data must be ${BLOCK} bytes, got ${data.length}`);
  const raw = [...data, ...u32le(addr), 0, 0, 0, 0, 0, 0x05];
  raw.push(xor(raw));
  return [0xf0, ...HEADER, ...packBits(raw), 0xf7];
}

/** Offsets of the standard blocks covering one sector; the last overlaps its neighbour to end on the boundary. */
export function tile(sectorSize = SECTOR, block = BLOCK): number[] {
  const offs: number[] = [];
  for (let o = 0; o < sectorSize - block; o += block) offs.push(o);
  if ((offs[offs.length - 1] as number) + block !== sectorSize) offs.push(sectorSize - block);
  return offs;
}

export type Reader = (off: number, n: number) => Promise<Uint8Array> | Uint8Array;

/**
 * The recovery `.syx` that rewrites the 128 KB sector at `sectorBase` (a physical NOR offset) with the bytes
 * `reader(off, n)` gives for it (a `DumpReader` over a ROM backup). Refuses sectors below the sound ROM.
 */
export async function buildSectorDownload(reader: Reader, sectorBase: number): Promise<Uint8Array> {
  if (sectorBase % SECTOR) throw new DownloadError(`sector_base ${hex(sectorBase)} is not ${hex(SECTOR)}-aligned`);
  if (sectorBase < SOUND_ROM_AT) {
    throw new DownloadError(
      `sector ${hex(sectorBase)} is below the sound ROM (${hex(SOUND_ROM_AT)}): the boot loader and the app live ` +
        `there; the app is put back with a firmware update, never a recovery`,
    );
  }
  const sect = await reader(sectorBase, SECTOR);
  if (sect.length !== SECTOR) {
    throw new DownloadError(`reader returned ${sect.length} bytes for sector ${hex(sectorBase)}, need ${SECTOR}`);
  }
  const offs = tile();
  const out = new Uint8Array(offs.length * (2 + HEADER.length + ((BLOCK + TRAILER) * 8) / 7));
  let at = 0;
  for (const off of offs) {
    const m = encodeBlock(sectorBase + off, sect.subarray(off, off + BLOCK));
    out.set(m, at);
    at += m.length;
  }
  return out;
}

/** The 128 KB sector base containing a flash address. */
export function sectorBaseOf(flashAddr: number): number {
  return Math.floor(flashAddr / SECTOR) * SECTOR;
}

/** Split a `.syx` into its F0…F7 messages. */
export function splitMessages(syx: Uint8Array): Uint8Array[] {
  const msgs: Uint8Array[] = [];
  let i = 0;
  while (i < syx.length) {
    if (syx[i] !== 0xf0) throw new DownloadError(`expected F0 at ${i}`);
    const j = syx.indexOf(0xf7, i);
    if (j < 0) throw new DownloadError(`no F7 after the F0 at ${i}`);
    msgs.push(syx.subarray(i, j + 1));
    i = j + 1;
  }
  return msgs;
}

function headerOk(m: Uint8Array): boolean {
  return HEADER.every((b, k) => m[1 + k] === b);
}

/**
 * The sector base a recovery `.syx` rewrites, after checking it is one `buildSectorDownload` would make: every
 * message a standard block with a good trailer and checksum, the first at the base of a sound-ROM sector (so the
 * loader erases it first) and no later one there (it would erase it again), every block inside that sector, and
 * the blocks covering it whole. Throws otherwise (a firmware update, a cut or edited file), so a wrong file is
 * never streamed to the loader.
 */
export function checkSectorDownload(syx: Uint8Array): number {
  const msgs = splitMessages(syx);
  const rawLen = BLOCK + TRAILER;
  const covered = new Uint8Array(SECTOR);
  let base: number | null = null;
  msgs.forEach((m, k) => {
    if (!headerOk(m) || (m.length - 2 - HEADER.length) * 7 !== rawLen * 8) {
      throw new DownloadError(`message ${k} is not a standard ${BLOCK}-byte download block`);
    }
    const raw = unpackBits(m.subarray(1 + HEADER.length, -1));
    const trailerOk = [0, 0, 0, 0, 0, 5].every((b, i) => raw[BLOCK + 4 + i] === b);
    if (!trailerOk || xor(raw, raw.length - 1) !== raw[raw.length - 1]) {
      throw new DownloadError(`message ${k}: bad trailer or checksum`);
    }
    const addr = readU32le(raw, BLOCK);
    if (base === null) {
      base = addr;
      if (base % SECTOR || base < SOUND_ROM_AT) {
        throw new DownloadError(`the first block is at ${hex(base)}, not the base of a sound-ROM sector`);
      }
    } else if (addr === base) {
      throw new DownloadError(
        `message ${k} is at the sector base ${hex(base)} again: the loader would erase the sector a second time, ` +
          `losing the blocks before it`,
      );
    }
    if (!(base <= addr && addr <= base + SECTOR - BLOCK)) {
      throw new DownloadError(`message ${k} at ${hex(addr)} is outside sector ${hex(base)}`);
    }
    covered.fill(1, addr - base, addr - base + BLOCK);
  });
  if (base === null || covered.includes(0)) throw new DownloadError("the blocks do not cover the whole sector");
  return base;
}

/** One message back to (load address, its 192 image bytes). */
export function decodeBlockData(msg: Uint8Array): [number, Uint8Array] {
  const raw = unpackBits(msg.subarray(1 + HEADER.length, -1));
  return [readU32le(raw, BLOCK), raw.slice(0, BLOCK)];
}

// ---- pacing ----------------------------------------------------------------------------------------------------
/**
 * Seconds to wait after sending a `msgLen`-byte message: its time on the 31250-baud line (10 bits a byte) x
 * LINE_MARGIN, plus MSG_GAP. The loader sends nothing back, so this is the only flow control.
 */
export function messageGap(msgLen: number): number {
  return ((msgLen * 10) / MIDI_BAUD) * LINE_MARGIN + MSG_GAP;
}

/**
 * The wait after each message (seconds); with `eraseWait`, the first one waits that long instead (a recovery). A
 * firmware update is paced by `updateGaps` instead (it waits after every block that starts a sector).
 */
export function gaps(msgs: ArrayLike<number>[], eraseWait: number | null = null): number[] {
  return msgs.map((m, k) => (k === 0 && eraseWait !== null ? eraseWait : messageGap(m.length)));
}

export interface StreamOptions {
  signal?: AbortSignal;
  /** After each message is handed to the output: (sent, total). */
  onProgress?: (sent: number, total: number) => void;
  /** Divide every wait by this (the Demo unit only; 1 for a real unit). */
  speed?: number;
  aheadMs?: number;
  now?: () => number;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Send `msgs` with timestamps: message k at ts = max(now, the previous ts + its wait), the waits from `gaps`,
 * never scheduling more than `aheadMs` ahead. Cancel (the signal) stops the scheduling; what is already scheduled
 * still goes out where the browser cannot take it back (Chrome has no MIDIOutput.clear()).
 */
async function stream(output: TimedOutput, msgs: Uint8Array[], waits: number[], opts: StreamOptions): Promise<number> {
  const speed = opts.speed ?? 1;
  await pacedSend(output, msgs, {
    delaysMs: waits.map((s) => (s * 1000) / speed),
    aheadMs: opts.aheadMs ?? AHEAD_MS,
    signal: opts.signal,
    onProgress: opts.onProgress,
    now: opts.now,
    wait: opts.wait,
  });
  return msgs.length;
}

/** (load address, image-byte length) of each update message, from its raw block (jtx-remote `block_layout`). */
export function blockLayout(msgs: Uint8Array[]): [number, number][] {
  return msgs.map((m) => {
    const raw = unpackBits(m.subarray(1 + HEADER.length, m.length - 1));
    const n = raw.length - TRAILER;
    if (n <= 0) throw new DownloadError("short message");
    return [readU32le(raw, n), n];
  });
}

/**
 * Indexes of the messages whose block holds a page at a 128 KB-aligned NOR address: the loader erases that sector,
 * synchronously, before programming the page. Pages run every PAGE bytes from the block's load address (jtx-remote
 * `sector_start_messages`). V2.07 (and stock 1.02): messages 0, 682 and 1365 (0x20000, 0x40000, 0x60000).
 */
export function sectorStartMessages(msgs: Uint8Array[]): number[] {
  const out: number[] = [];
  blockLayout(msgs).forEach(([addr, n], k) => {
    for (let p = 0; p < n; p += PAGE) {
      if ((addr + p) % SECTOR === 0) {
        out.push(k);
        return;
      }
    }
  });
  return out;
}

/**
 * The delays (seconds) `streamUpdate` waits after each message of a firmware update (jtx-remote `update_gaps`):
 * `messageGap` of its length, except `eraseWait` after each `sectorStartMessages` one. During the erase the
 * loader's receive ring keeps filling with no flow control, so without the wait it drops bytes and hangs at "Csum!"
 * (seen on a unit, 25 Dec 2026).
 */
export function updateGaps(syx: Uint8Array, eraseWait = ERASE_WAIT): number[] {
  const msgs = splitMessages(syx);
  const starts = new Set(sectorStartMessages(msgs));
  return msgs.map((m, k) => (starts.has(k) ? eraseWait : messageGap(m.length)));
}

/** The delays (seconds) `streamDownload` waits after each block of a recovery: the erase wait first. */
export function recoveryGaps(syx: Uint8Array, eraseWait = ERASE_WAIT): number[] {
  return gaps(splitMessages(syx), eraseWait);
}

/**
 * Stream a recovery `.syx` (checked by `checkSectorDownload` first) to a unit in Download Ready. The first block
 * erases the sector, so ERASE_WAIT passes before the rest. Returns the number of blocks sent.
 */
export async function streamDownload(output: TimedOutput, syx: Uint8Array, opts: StreamOptions = {}): Promise<number> {
  checkSectorDownload(syx);
  return stream(output, splitMessages(syx), recoveryGaps(syx), opts);
}

/**
 * Stream a firmware update to a unit in Download Ready, each message followed by its line time x 1.3 + 15 ms, and
 * ERASE_WAIT (4 s) after each message that starts a 128 KB sector (`updateGaps`). A stopped send is put right by a
 * whole resend, never a part (a part would erase a sector at its first sector-start block). The caller decides which files may be sent (`firmware.ts` `refuseToSend`,
 * which `LoaderSend` checks last).
 */
export async function streamUpdate(output: TimedOutput, syx: Uint8Array, opts: StreamOptions = {}): Promise<number> {
  return stream(output, splitMessages(syx), updateGaps(syx), opts);
}

/** The time a stream takes on the line (seconds). */
export function streamSeconds(waits: number[]): number {
  return waits.reduce((a, b) => a + b, 0);
}
