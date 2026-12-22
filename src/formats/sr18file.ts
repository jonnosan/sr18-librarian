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

// ---- the restore subset (M4): blocks, files, the setup, patterns, songs, drum kits and bass programs ------------
// Port of jtx-remote `formats/sr18file.py` (allocate, read_files, check_image, capture_files, setup_file, Pattern,
// Song, Program, decode): what the bank builder writes and what a restore is checked with. vectors/bank.json and
// vectors/restore.json hold it to the Python.
export const BLOCK_DATA = 60; // file bytes per block
export const FREE = 0xf; // block type of a free block
export const SETUP = 1;
export const PATTERN = 2;
export const SONG = 3;
export const KIT = 4;
export const BASS = 5;
export const TYPE_NAMES: Record<number, string> = { 1: "setup", 2: "pattern", 3: "song", 4: "drum kit", 5: "bass program" };
export const NFILE_TYPE = 6;
export const NFILE_ID = 100;
export const FS_BLOCKS = 16384;
export const FS_BLOCKS_SMALL = 2048;
export const TICKS_PER_QUARTER = 96;
export const MAX_PATTERN_TICKS = 12288;
export const MAX_SONG_STEPS = 254;

/** A file's key, "type:id" (the Python's (type, id) tuple). */
export const fileKey = (type: number, id: number): string => `${type}:${id}`;
export function parseKey(k: string): [number, number] {
  const [t, i] = k.split(":");
  return [Number(t), Number(i)];
}

export interface BlockHeader {
  type: number;
  id: number;
  seq: number;
  nbytes: number;
  reserved: number;
  top: number;
}

export function readHeader(block: ArrayLike<number>): BlockHeader {
  const w = ((block[0] as number) | ((block[1] as number) << 8) | ((block[2] as number) << 16) | ((block[3] as number) << 24)) >>> 0;
  return { type: w & 0xf, id: (w >>> 4) & 0x7f, seq: (w >>> 11) & 0xfff, nbytes: (w >>> 23) & 0x3f, reserved: (w >>> 29) & 3, top: w >>> 31 };
}

export function headerWord(h: { type: number; id: number; seq: number; nbytes: number; reserved?: number; top?: number }): number[] {
  const w = (h.type | (h.id << 4) | (h.seq << 11) | (h.nbytes << 23) | ((h.reserved ?? 0) << 29) | ((h.top ?? 1) << 31)) >>> 0;
  return [w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, w >>> 24];
}

/** What the mount's block check would free this block for. */
export function headerProblems(h: BlockHeader, fsBlocks = FS_BLOCKS): string[] {
  const out: string[] = [];
  if (h.type >= NFILE_TYPE) out.push(`type ${h.type}`);
  if (h.id >= NFILE_ID) out.push(`id ${h.id}`);
  if (h.nbytes > BLOCK_DATA) out.push(`nbytes ${h.nbytes}`);
  if (h.seq >= fsBlocks) out.push(`sequence ${h.seq}`);
  if (h.reserved) out.push("bits 29-30 set");
  return out;
}

function sum(b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < b.length; i++) s += b[i] as number;
  return s;
}

export function checksum(body: ArrayLike<number>): number {
  return ~sum(body) & 0xff;
}

export function withChecksum(body: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(body.length + 1);
  out.set(Array.from(body));
  out[body.length] = checksum(body);
  return out;
}

export function checksumOk(f: ArrayLike<number>): boolean {
  return f.length > 0 && (sum(f) & 0xff) === 0xff;
}

export function blocksNeeded(size: number): number {
  return Math.ceil(size / BLOCK_DATA);
}

function keyOrder(a: string, b: string): number {
  const [ta, ia] = parseKey(a);
  const [tb, ib] = parseKey(b);
  return ta - tb || ia - ib;
}

/** Whole files keyed "type:id" -> 64-byte blocks, file after file in key order; a last block's spare bytes 0xFF. */
export function allocate(files: Map<string, Uint8Array>): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const k of [...files.keys()].sort(keyOrder)) {
    const [type, id] = parseKey(k);
    const f = files.get(k) as Uint8Array;
    if (!(type >= 1 && type < NFILE_TYPE) || !(id >= 0 && id < NFILE_ID)) {
      throw new SR18FileError(`file type ${type} id ${id} out of range`);
    }
    if (!checksumOk(f)) throw new SR18FileError(`${TYPE_NAMES[type]} ${id}: its bytes don't sum to 0xFF (checksum missing?)`);
    for (let seq = 0, i = 0; i < f.length; seq++, i += BLOCK_DATA) {
      const part = f.subarray(i, i + BLOCK_DATA);
      const b = new Uint8Array(BLOCK).fill(0xff);
      b.set(headerWord({ type, id, seq, nbytes: part.length }));
      b.set(part, 4);
      out.push(b);
    }
  }
  return out;
}

/** The serial flash (or any image) as 64-byte blocks. */
export function sfBlocks(img: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let o = 0; o + BLOCK <= img.length; o += BLOCK) out.push(img.subarray(o, o + BLOCK));
  return out;
}

/** {"type:id": file bytes} from blocks in any order (free blocks skipped); a chain with a gap is refused. */
export function readFiles(blocks: ArrayLike<number>[]): Map<string, Uint8Array> {
  const chains = new Map<string, [number, ArrayLike<number>][]>();
  for (const b of blocks) {
    const h = readHeader(b);
    if (h.type === FREE) continue;
    const k = fileKey(h.type, h.id);
    const data = Array.prototype.slice.call(b, 4, 4 + h.nbytes) as number[];
    const ch = chains.get(k);
    if (ch) ch.push([h.seq, data]);
    else chains.set(k, [[h.seq, data]]);
  }
  const out = new Map<string, Uint8Array>();
  for (const [k, ch] of chains) {
    ch.sort((a, b) => a[0] - b[0]);
    if (ch.some(([s], i) => s !== i)) {
      const [t, i] = parseKey(k);
      throw new SR18FileError(`file (${t}, ${i}): sequence numbers [${ch.map(([s]) => s).join(", ")}] are not 0..n-1`);
    }
    const n = ch.reduce((a, [, d]) => a + d.length, 0);
    const f = new Uint8Array(n);
    let at = 0;
    for (const [, d] of ch) {
      f.set(Array.from(d), at);
      at += d.length;
    }
    out.set(k, f);
  }
  return out;
}

/** Everything the mount would free in these blocks, as text; [] when it would keep them all. */
export function checkImage(blocks: ArrayLike<number>[], fsBlocks = FS_BLOCKS): string[] {
  const out: string[] = [];
  if (blocks.length > fsBlocks) out.push(`${blocks.length} blocks, the filesystem holds ${fsBlocks}`);
  const chains = new Map<string, BlockHeader[]>();
  blocks.forEach((b, n) => {
    if (b.length !== BLOCK) {
      out.push(`block ${n}: ${b.length} bytes`);
      return;
    }
    const h = readHeader(b);
    if (h.type === FREE) return;
    for (const p of headerProblems(h, fsBlocks)) out.push(`block ${n}: ${p}`);
    const k = fileKey(h.type, h.id);
    const ch = chains.get(k);
    if (ch) ch.push(h);
    else chains.set(k, [h]);
  });
  for (const [k, hs] of chains) {
    const [t, i] = parseKey(k);
    hs.sort((a, b) => a.seq - b.seq);
    if (hs.some((h, j) => h.seq !== j)) out.push(`type ${t} id ${i}: sequence [${hs.map((h) => h.seq).join(", ")}]`);
    if (hs.slice(0, -1).some((h) => h.nbytes !== BLOCK_DATA)) out.push(`type ${t} id ${i}: a block before the last is not full`);
  }
  try {
    for (const [k, f] of readFiles(blocks)) {
      const [t, i] = parseKey(k);
      if (!checksumOk(f)) out.push(`type ${t} id ${i}: bytes don't sum to 0xFF`);
    }
  } catch (e) {
    if (!(e instanceof SR18FileError)) throw e;
    out.push(e.message);
  }
  return out;
}

/** Group messages into dumps: each starts at 04 and ends at its 06. */
export function splitDumps(msgs: Uint8Array[]): Uint8Array[][] {
  const dumps: Uint8Array[][] = [];
  let cur: Uint8Array[] | null = null;
  for (const m of msgs) {
    const c = command(m);
    if (c === HEADER) {
      if (cur && cur.length) dumps.push(cur);
      cur = [m];
    } else if (cur !== null) {
      cur.push(m);
      if (c === END) {
        dumps.push(cur);
        cur = null;
      }
    }
  }
  if (cur && cur.length) dumps.push(cur);
  return dumps;
}

/** The files of the last dump in a capture that holds any (a dump of a unit with nothing saved holds none). */
export function captureFiles(blob: Uint8Array): Map<string, Uint8Array> {
  const dumps = splitDumps(splitMessages(blob));
  for (let i = dumps.length - 1; i >= 0; i--) {
    const fs = readFiles(dumpBlocks(dumps[i] as Uint8Array[]));
    if (fs.size) return fs;
  }
  throw new SR18FileError("no dump in this capture holds any file (nothing was saved on the unit)");
}

// -- the setup (type 1, id 0)
export const SETUP_LEN = 128;
const LAYER_NAMES = ["drums", "perc", "bass"] as const;
export const SETUP_FIELDS = new Map<number, string>([
  [0x00, "format"], [0x01, "midi.clock_in"], [0x02, "midi.clock_out"], [0x03, "midi.thru"], [0x04, "midi.pgm_change"],
  [0x49, "record.quantize"], [0x4a, "record.swing"], [0x4b, "record.click"], [0x4c, "record.click_vol"],
  [0x4d, "record.velocity"], [0x4e, "record.gate"], [0x53, "panel.backlight"], [0x54, "panel.leds"],
  [0x55, "battery.low_warning"], [0x56, "tempo.mode"], [0x57, "kit.set_mode"],
]);
LAYER_NAMES.forEach((name, b) => {
  const o = 0x09 + 20 * b;
  SETUP_FIELDS.set(o, `${name}.channel`);
  SETUP_FIELDS.set(o + 1, `${name}.in`);
  SETUP_FIELDS.set(o + 2, `${name}.out`);
  SETUP_FIELDS.set(o + 3, `${name}.note_map`);
  for (let p = 0; p < 12; p++) SETUP_FIELDS.set(o + 8 + p, `${name}.pad${p + 1}_note`);
});
for (let p = 0; p < 12; p++) {
  SETUP_FIELDS.set(0x68 + 2 * p, `pattern_play.pad${p + 1}`);
  SETUP_FIELDS.set(0x69 + 2 * p, `pattern_play.pad${p + 1}_flags`);
}
export const SETUP_OFFSET = new Map<string, number>([...SETUP_FIELDS].map(([o, n]) => [n, o]));
export const DRUM_PAD_NOTES = [36, 38, 37, 42, 44, 46, 48, 47, 41, 49, 51, 53];
export const PERC_PAD_NOTES = [60, 61, 63, 64, 62, 75, 67, 68, 65, 66, 69, 80];
export const FACTORY: Record<string, number> = {
  format: 1, "midi.clock_in": 0, "midi.clock_out": 0, "midi.thru": 0, "midi.pgm_change": 0,
  "drums.channel": 10, "perc.channel": 10, "bass.channel": 1, "drums.in": 1, "perc.in": 1, "bass.in": 1,
  "drums.out": 0, "perc.out": 0, "bass.out": 0, "record.quantize": 5, "record.swing": 0, "record.click": 1,
  "record.click_vol": 70, "record.velocity": 1, "record.gate": 80, "panel.backlight": 10, "panel.leds": 1,
  "battery.low_warning": 70, "tempo.mode": 0, "kit.set_mode": 1,
};
DRUM_PAD_NOTES.forEach((n, p) => (FACTORY[`drums.pad${p + 1}_note`] = n));
PERC_PAD_NOTES.forEach((n, p) => (FACTORY[`perc.pad${p + 1}_note`] = n));
for (let p = 0; p < 12; p++) {
  FACTORY[`pattern_play.pad${p + 1}`] = p;
  FACTORY[`pattern_play.pad${p + 1}_flags`] = 1;
}

/** The setup file (129 bytes, checksum included): FACTORY, then `values` over it by field name. */
export function setupFile(values: Record<string, number> | null = null): Uint8Array {
  const v = { ...FACTORY, ...(values ?? {}) };
  const body = new Uint8Array(SETUP_LEN);
  for (const [name, x] of Object.entries(v)) {
    const o = SETUP_OFFSET.get(name);
    if (o === undefined) throw new SR18FileError(`unknown setup field ${name}`);
    body[o] = x;
  }
  return withChecksum(body);
}

export function readSetup(f: Uint8Array): Record<string, number> {
  if (f.length !== SETUP_LEN + 1 || f[0] !== 1) throw new SR18FileError("not a setup file (129 bytes, format 1)");
  const out: Record<string, number> = {};
  for (const [o, name] of SETUP_FIELDS) out[name] = f[o] as number;
  return out;
}

// -- small helpers
const u16 = (b: ArrayLike<number>, o: number) => (b[o] as number) | ((b[o + 1] as number) << 8);
const le16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
/** Python's bytes.split(b"\0")[0].decode("latin-1"). */
export function text(b: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < b.length; i++) {
    const c = b[i] as number;
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}
/** A string as latin-1 bytes (Python's .encode("latin-1"); a character above U+00FF throws, as Python does). */
export function latin1(s: string): number[] {
  return Array.from(s, (c) => {
    const x = c.codePointAt(0) as number;
    if (x > 0xff) throw new SR18FileError(`'latin-1' codec can't encode ${JSON.stringify(c)}`);
    return x;
  });
}
const ljust = (b: number[], n: number) => (b.length >= n ? b : [...b, ...new Array<number>(n - b.length).fill(0)]);

// -- patterns (type 2)
export const LAYERS_ORDER = LAYER_NAMES;
export const VARIANTS = ["A", "A fill", "B", "B fill"] as const;
export const DRUMS = 0;
export const PERC = 1;
export const BASSLAYER = 2;

export type PatternEvent =
  | { kind: "note"; t: number; pad: number; vel: number; length: number }
  | { kind: "bend"; t: number; value: number }
  | { kind: "note0"; t: number; pad: number; vel: number };

export const preset = (n: number) => 0x8000 | n;

export class Pattern {
  name = "";
  beats = 4;
  unit = 4;
  bars = 2;
  tempo = 120;
  kit = preset(0);
  bass = preset(0);
  transpose = 0;
  tracks: PatternEvent[][] = Array.from({ length: 12 }, () => []);
  reserved: Uint8Array = new Uint8Array(15);

  constructor(init: Partial<Pick<Pattern, "name" | "beats" | "unit" | "bars" | "tempo" | "kit" | "bass" | "transpose">> = {}) {
    Object.assign(this, init);
  }

  get ticks(): number {
    return Math.floor((this.beats * TICKS_PER_QUARTER * 4 * this.bars) / this.unit);
  }

  track(layer: number, variant = 0): PatternEvent[] {
    return this.tracks[4 * layer + variant] as PatternEvent[];
  }

  problems(): string[] {
    const out: string[] = [];
    if (![4, 8, 16].includes(this.unit) || !(this.ticks >= 1 && this.ticks <= MAX_PATTERN_TICKS)) {
      out.push(`length ${this.ticks} ticks (${this.beats}/${this.unit} x ${this.bars})`);
    }
    if (latin1(this.name).length > 8) out.push(`name '${this.name}' longer than 8`);
    this.tracks.forEach((ev, i) => {
      const where = `${LAYER_NAMES[Math.floor(i / 4)]} ${VARIANTS[i % 4]}`;
      const ts = ev.map((e) => e.t);
      if (ts.some((t, j) => j > 0 && t < (ts[j - 1] as number))) out.push(`${where}: events out of time order`);
      for (const e of ev) {
        if (!(e.t >= 0 && e.t < this.ticks)) out.push(`${where}: event at ${e.t}, outside 0..${this.ticks - 1}`);
        if (e.kind === "bend" && Math.floor(i / 4) !== BASSLAYER) out.push(`${where}: a bend off the bass track`);
        if (e.kind !== "bend" && !(e.vel >= 1 && e.vel <= 127)) out.push(`${where}: velocity ${e.vel}`);
        if (e.kind !== "bend" && Math.floor(i / 4) !== BASSLAYER && !(e.pad >= 0 && e.pad < 12)) out.push(`${where}: pad ${e.pad}`);
        if (e.kind === "note" && !(e.length >= 1 && e.length <= 0xffff)) out.push(`${where}: length ${e.length}`);
      }
    });
    return out;
  }

  /** The pattern file, checksum included. */
  file(): Uint8Array {
    const out: number[] = [1, this.beats, this.unit, this.bars, ...le16(this.tempo), ...this.reserved.subarray(0, 4)];
    out.push(...ljust(latin1(this.name), 8), ...le16(this.kit), ...le16(this.bass), this.transpose & 0xff, ...this.reserved.subarray(4));
    for (const ev of this.tracks) {
      out.push(...le16(ev.length));
      for (const e of ev) {
        if (e.kind === "note") out.push(...le16((e.t << 2) | 1), e.pad, e.vel, ...le16(e.length));
        else if (e.kind === "bend") out.push(...le16((e.t << 2) | 2), ...le16(e.value & 0xffff));
        else out.push(...le16(e.t << 2), e.pad, e.vel);
      }
    }
    return withChecksum(out);
  }

  static read(f: Uint8Array): Pattern {
    if (f[0] !== 1) throw new SR18FileError(`pattern format ${f[0]}: the reader takes only 1`);
    const p = new Pattern({
      name: text(f.subarray(10, 18)), beats: f[1] as number, unit: f[2] as number, bars: f[3] as number,
      tempo: u16(f, 4), kit: u16(f, 18), bass: u16(f, 20), transpose: ((f[22] as number) << 24) >> 24,
    });
    p.reserved = Uint8Array.from([...f.subarray(6, 10), ...f.subarray(23, 34)]);
    p.tracks = [];
    let pos = 34;
    for (let k = 0; k < 12; k++) {
      const n = u16(f, pos);
      pos += 2;
      const ev: PatternEvent[] = [];
      for (let j = 0; j < n; j++) {
        const w = u16(f, pos);
        const tag = w & 3;
        const t = w >> 2;
        if (tag === 1) {
          ev.push({ kind: "note", t, pad: f[pos + 2] as number, vel: f[pos + 3] as number, length: u16(f, pos + 4) });
          pos += 6;
        } else if (tag === 2) {
          ev.push({ kind: "bend", t, value: (u16(f, pos + 2) << 16) >> 16 });
          pos += 4;
        } else if (tag === 0) {
          ev.push({ kind: "note0", t, pad: f[pos + 2] as number, vel: f[pos + 3] as number });
          pos += 4;
        } else throw new SR18FileError(`event tag 3 at byte ${pos}: the firmware rejects the file`);
      }
      p.tracks.push(ev);
    }
    if (pos !== f.length - 1) throw new SR18FileError(`pattern ends at byte ${pos}, the file has ${f.length - 1} before its checksum`);
    return p;
  }
}

// -- songs (type 3)
export interface Step {
  pattern: number;
  b?: boolean;
  preset?: boolean;
  fill?: number;
}
export interface TempoChange {
  step: number;
  beat: number;
  bpm: number;
  high?: number;
}

export class Song {
  reserved: Uint8Array = new Uint8Array(13);
  constructor(
    public name = "",
    public tempo = 120,
    public steps: Step[] = [],
    public tempos: TempoChange[] = [],
  ) {}

  problems(): string[] {
    const out: string[] = [];
    if (!(this.tempo >= 30 && this.tempo <= 255)) out.push(`tempo ${this.tempo}`);
    if (this.steps.length > MAX_SONG_STEPS) out.push(`${this.steps.length} steps, at most ${MAX_SONG_STEPS}`);
    for (const s of this.steps) {
      const fill = s.fill ?? 0;
      if (!(s.pattern >= 0 && s.pattern <= (s.preset ? 124 : 99)) || !(fill >= 0 && fill < 1 << 14)) out.push(`step ${JSON.stringify(s)}`);
    }
    for (const c of this.tempos) {
      if (!(c.bpm >= 30 && c.bpm <= 300) || !(c.step >= 0 && c.step < this.steps.length) || !(c.beat >= 0 && c.beat <= 255)) {
        out.push(`tempo change ${JSON.stringify(c)}`);
      }
    }
    return out;
  }

  file(): Uint8Array {
    const out: number[] = [1, ...ljust(latin1(this.name), 8), this.tempo, ...this.reserved, ...le16(this.steps.length)];
    for (const s of this.steps) out.push(...le16((s.fill ?? 0) | (Number(!!s.b) << 14) | (Number(!!s.preset) << 15)), s.pattern);
    out.push(...le16(this.tempos.length));
    for (const c of this.tempos) out.push(c.step, c.beat, ...le16(c.bpm | ((c.high ?? 0) << 9)));
    return withChecksum(out);
  }

  static read(f: Uint8Array): Song {
    const s = new Song(text(f.subarray(1, 9)), f[9] as number);
    s.reserved = f.slice(10, 23);
    let n = u16(f, 23);
    let pos = 25;
    for (let j = 0; j < n; j++) {
      const w = u16(f, pos);
      s.steps.push({ pattern: f[pos + 2] as number, b: !!((w >> 14) & 1), preset: !!(w >> 15), fill: w & 0x3fff });
      pos += 3;
    }
    n = u16(f, pos);
    pos += 2;
    for (let j = 0; j < n; j++) {
      const w = u16(f, pos + 2);
      s.tempos.push({ step: f[pos] as number, beat: f[pos + 1] as number, bpm: w & 0x1ff, high: w >> 9 });
      pos += 4;
    }
    if (pos !== f.length - 1) throw new SR18FileError(`song ends at byte ${pos}, the file has ${f.length - 1} before its checksum`);
    return s;
  }
}

// -- drum kits (type 4) and bass programs (type 5)
export interface Pad {
  sound: number[]; // the sound's name, 8 bytes
  level: number;
  aux: number;
  pan: number;
  eq: number;
  fx: number;
  assign: number;
  tune: number;
  filter: number;
  decay: number;
  attack?: number;
  release?: number;
}

export const padName = (p: Pad): string => text(p.sound);

export class Program {
  format = 3;
  b1 = 0;
  npadsByte = 24;
  rec = 14;
  eq = 0;
  reverb = 0;
  levelA = 99;
  levelB = 99;
  constructor(
    public name: string,
    public pads: Pad[],
    opts: Partial<Pick<Program, "format" | "b1" | "npadsByte" | "rec" | "eq" | "reverb" | "levelA" | "levelB">> = {},
  ) {
    Object.assign(this, opts);
  }

  file(): Uint8Array {
    const out: number[] = [this.format, this.b1, this.npadsByte, this.rec, this.eq, this.reverb, this.levelA, this.levelB];
    out.push(...ljust(latin1(this.name), 8));
    for (const p of this.pads) {
      const w = p.fx | (p.assign << 7) | ((p.tune & 0x1f) << 11);
      out.push(...p.sound, p.level | (p.aux << 7), p.pan | (p.eq << 7), ...le16(w), p.filter, p.decay);
      if (this.rec === 16) out.push(p.attack as number, p.release as number);
    }
    return withChecksum(out);
  }

  static read(f: Uint8Array): Program {
    const n = (f[2] as number) & 0x3f;
    const rec = f[3] as number;
    const pads: Pad[] = [];
    let pos = 16;
    for (let j = 0; j < n; j++) {
      const r = f.subarray(pos, pos + rec);
      const w = u16(r, 10);
      const tune = w >> 11;
      const p: Pad = {
        sound: Array.from(r.subarray(0, 8)), level: (r[8] as number) & 0x7f, aux: (r[8] as number) >> 7,
        pan: (r[9] as number) & 0x7f, eq: (r[9] as number) >> 7, fx: w & 0x7f, assign: (w >> 7) & 0xf,
        tune: tune & 0x10 ? tune - 32 : tune, filter: r[12] as number, decay: r[13] as number,
      };
      if (rec === 16) {
        p.attack = r[14] as number;
        p.release = r[15] as number;
      }
      pads.push(p);
      pos += rec;
    }
    if (pos !== f.length - 1) throw new SR18FileError(`program ends at byte ${pos}, the file has ${f.length - 1} before its checksum`);
    return new Program(text(f.subarray(8, 16)), pads, {
      format: f[0] as number, b1: f[1] as number, npadsByte: f[2] as number, rec, eq: f[4] as number,
      reverb: f[5] as number, levelA: f[6] as number, levelB: f[7] as number,
    });
  }
}

/** A file by its type: a setup record, Pattern, Song or Program. */
export function decode(type: number, f: Uint8Array): Record<string, number> | Pattern | Song | Program {
  if (type === SETUP) return readSetup(f);
  if (type === PATTERN) return Pattern.read(f);
  if (type === SONG) return Song.read(f);
  if (type === KIT || type === BASS) return Program.read(f);
  throw new SR18FileError(`file type ${type}`);
}
