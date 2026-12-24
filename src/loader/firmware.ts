/**
 * V2.07 from the user's own stock 1.02 update file, and which firmware files may be sent. Port of jtx-remote
 * `jtxremote/devices/sr18_firmware.py`.
 *
 * V2.07 is Alesis' app 1.02 with four edits (the monitor, the parser accepting command 0x08, the dispatcher hook,
 * the version string). Only OUR bytes are here, with a SHA-256 of the stock bytes each edit replaces: `buildV207`
 * checks the whole stock file and each edit site, applies the edits, re-encodes the messages that changed, and
 * requires the result to be byte for byte the documented V2.07.
 *
 * The Demo unit has its own "stock" file, made in code from a rule (no Alesis bytes; `demoStockFile`). The page
 * builds a demo V2.07 from it with the same edits, unchecked; a real unit refuses both demo files by their SHA.
 */
import { sha256Hex } from "../rom/sums";
import { fromHex, u32le } from "../core/wire";
import { BLOCK, HEADER, TRAILER, blockLayout, splitMessages, unpackBits } from "./download";

export const STOCK_SHA256 = "01ab6ea6a5001d3afa3959c51eccc6de570aaa6baa3f1110c3422dc606197429"; // ld32-app-1.02.syx
export const V207_SHA256 = "34f7b0349015a55680b8173fa92b26cb1d0a11cc14e4abb371537890addddb0a"; // stock + EDITS
export const APP_AT = 0x20000; // the app's NOR offset: the update's first block
export const VERSION_OFFSET = 0x42af4; // the version string in the app image

/** [what, image offset, SHA-256 of the stock bytes there (null: unchecked), the new bytes as hex]. */
export type Edit = readonly [string, number, string | null, string];

export const EDITS: readonly Edit[] = [
  ["dispatcher hook (FUN_d368 -> JUMP.L monitor)", 0xd3b2, "b7b111308e77fae115b21145a6d6e54c7f530f1fc0598f13c0ef4dbb24cff7b6", "20e223c1"],
  ["parser: accept command 0x08", 0x13a8a, "b778ff3f6db96c2f9951ad2adb487c9e6fd438a1f3276dc60c1d1f00863ebaa9", "4060"],
  [
    "the V2.07 monitor (512 B over assert strings)",
    0x3e338,
    "274f778b2a54d475dae328ae14f81b3c23030fd018792e095dcd3a9352a1d708",
    "0108061009e1a2d349e1000051004260110809104d3000e30c0009e1a8d349e10000510009e17ad349e10000510000e80400e30509320bac9fe40100070c11180f0c1e18170c40181f0c651800e3880080e17f0000e37c00073000e379006f2000e37e0080e1400000e3720020e1010000e36e0080e14d0000e36a0060204332106c00e3ac00203000e3b700283000e3670080e1410000e35b00043000e37b00053000e389002432050c4918269882c6e68100e34d0082c6e68082c6208100e34700fd67f22f4332106c00e38800203000e39300283024320660050c0c180098204f0198e14fe14e08564043209a8651fd67f42f00e3340080e1420000e32800043000e3480082c6ce8082c6388100e31f0015204332106c00e3610020300c32006001606100203000e31a0080e1430000e30e00043000e32e00012080e1f70000e30600a30501e800001000670109e19c5649e10100610027011000670180e1f000ffe3f5ff80e10000ffe3f1ff80e10000ffe3edff80e10e00ffe3e9ff80e12d00ffe3e5ff80e10800ffe3e1ff270110006701700530302f6082c6ce8082c63881ffe3d5ff3e4eff67070cf71330052701100067017005303082c6ce8082c63881ffe3c5ff3e4e82c6ce8082c63881ffe3beff30052701100000980198394f08560198714f08560198a94f08560198e14f0856100000980198394f08561000",
  ],
  ["version string", 0x42af4, "a413936192432319623a4191f7d118c037d4a16afdc04b9632f6eed9e7931c4b", "56322e3037"],
];

/** The edits with no stock-byte checks: for the Demo unit's made-up stock file. */
export const UNCHECKED_EDITS: readonly Edit[] = EDITS.map(([w, at, , hex]) => [w, at, null, hex] as const);

export class FirmwareError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "FirmwareError";
  }
}

function hx(n: number): string {
  return "0x" + n.toString(16);
}

/** One update message -> its raw block (image bytes, address, trailer, XOR). Leftover bits are dropped. */
export function decodeMessage(msg: Uint8Array): Uint8Array {
  return unpackBits(msg.subarray(1 + HEADER.length, msg.length - 1));
}

/** A raw block -> its message, packed MSB first (a short last group zero-filled), which must be `length` long. */
export function encodeMessage(raw: ArrayLike<number>, length: number): Uint8Array {
  const out: number[] = [0xf0, ...HEADER];
  let acc = 0;
  let nbits = 0;
  for (let i = 0; i < raw.length; i++) {
    acc = ((acc << 8) | ((raw[i] as number) & 0xff)) & 0x7fff;
    nbits += 8;
    while (nbits >= 7) {
      nbits -= 7;
      out.push((acc >> nbits) & 0x7f);
    }
  }
  if (nbits) out.push((acc << (7 - nbits)) & 0x7f);
  out.push(0xf7);
  if (out.length !== length) throw new FirmwareError(`re-encoded message is ${out.length} bytes, the original ${length}`);
  return Uint8Array.from(out);
}

/** [image offset, length] of each raw block's image data: the blocks end to end in file order. */
export function imageSpans(raws: ArrayLike<number>[]): [number, number][] {
  const spans: [number, number][] = [];
  let off = 0;
  for (const r of raws) {
    const n = r.length - TRAILER;
    spans.push([off, n]);
    off += n;
  }
  return spans;
}

/** The XOR a raw block ends with: every byte before it (full 8 bits). */
export function blockXor(raw: ArrayLike<number>): number {
  let x = 0;
  for (let i = 0; i < raw.length - 1; i++) x ^= raw[i] as number;
  return x & 0xff;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Apply `edits` to an update file: each may span blocks; the bytes it replaces are checked against its SHA-256
 * (unless null); every block's XOR is recomputed; a block that changed is re-encoded to its original length and
 * every other message kept byte for byte. No whole-file check: `buildV207` adds those.
 */
export async function applyEdits(syx: Uint8Array, edits: readonly Edit[] = EDITS): Promise<Uint8Array> {
  const msgs = splitMessages(syx);
  const raws = msgs.map(decodeMessage);
  if (raws.some((r) => r.length <= TRAILER)) throw new FirmwareError("short message");
  const spans = imageSpans(raws);
  for (const [what, at, oldSha, newHex] of edits) {
    const neu = fromHex(newHex);
    const old: number[] = [];
    spans.forEach(([s, n], k) => {
      const lo = Math.max(at, s);
      const hi = Math.min(at + neu.length, s + n);
      if (lo < hi) {
        const r = raws[k] as Uint8Array;
        old.push(...r.subarray(lo - s, hi - s));
        r.set(neu.subarray(lo - at, hi - at), lo - s);
      }
    });
    if (old.length !== neu.length) throw new FirmwareError(`${what} at ${hx(at)}: runs past the end of the image`);
    if (oldSha !== null && (await sha256Hex(Uint8Array.from(old))) !== oldSha) {
      throw new FirmwareError(`${what} at ${hx(at)}: the stock bytes there are not the expected ones`);
    }
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  msgs.forEach((m, k) => {
    const r = raws[k] as Uint8Array;
    r[r.length - 1] = blockXor(r);
    const keep = sameBytes(decodeMessage(m), r);
    const out = keep ? m : encodeMessage(r, m.length);
    parts.push(out);
    total += out.length;
  });
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * The V2.07 update file from Alesis' stock 1.02: `applyEdits(stock, EDITS)` between two SHA-256 gates. Throws if
 * the stock file isn't Alesis' 1.02 or an edit site doesn't hold the stock bytes, or the result isn't exactly
 * the documented V2.07.
 */
export async function buildV207(stock: Uint8Array): Promise<Uint8Array> {
  if ((await sha256Hex(stock)) !== STOCK_SHA256) {
    throw new FirmwareError("not the stock ld32-app-1.02.syx (SHA-256 differs); use Alesis' own update file");
  }
  const out = await applyEdits(stock, EDITS);
  if ((await sha256Hex(out)) !== V207_SHA256) {
    throw new FirmwareError("the result is not byte for byte the documented V2.07 (SHA-256 differs); not written");
  }
  return out;
}

/**
 * The decoded app image an update file writes: its blocks' image bytes laid end to end, checked to load contiguously
 * from APP_AT (so NOR address = APP_AT + image offset). jtx-remote `update_image`; throws otherwise.
 */
export function updateImage(syx: Uint8Array): Uint8Array {
  const msgs = splitMessages(syx);
  const layout = blockLayout(msgs);
  const out = new Uint8Array(layout.reduce((a, [, n]) => a + n, 0));
  let at = 0;
  msgs.forEach((m, k) => {
    const [addr, n] = layout[k] as [number, number];
    if (addr !== APP_AT + at) {
      throw new FirmwareError(`message ${k} loads at ${hx(addr)}, not ${hx(APP_AT + at)}: not one contiguous app image`);
    }
    out.set(decodeMessage(m).subarray(0, n), at);
    at += n;
  });
  return out;
}

/** Which firmware file this is, by SHA-256: "stock 1.02", "V2.07", or null (jtx-remote `identify`). */
export function identifySha(sha: string): "stock 1.02" | "V2.07" | null {
  return sha === STOCK_SHA256 ? "stock 1.02" : sha === V207_SHA256 ? "V2.07" : null;
}

// ---- the Demo unit's firmware: made in code, our bytes ------------------------------------------------------------
/** The rule the made-up app image follows (vectors/gen_vectors.py `SYN`): as long as Alesis' app 1.02. */
export const DEMO_IMAGE = { n: 1706 * 192 + 80, mul: 29, add: 7, version: "V1.02" } as const;
/** SHA-256 of the Demo unit's stock file and of the demo V2.07 built from it (checked against the vectors). */
export const DEMO_STOCK_SHA256 = "c4ecc98482cf4f69cb3e0b272c75b8e45733ca3edcdc03e65a4601e50a49e9ed";
export const DEMO_V207_SHA256 = "7b8010f390060b26c20d684919625a04b2fdf1b629b77ebba7f779974eda9e91";
export const DEMO_STOCK_NAME = "demo-unit-stock-1.02.syx";

/** An update file for `image` loaded at `base`: 192-byte blocks (a shorter last one), each with its trailer. */
export function buildUpdateFile(image: Uint8Array, base = APP_AT): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let k = 0; k < image.length; k += BLOCK) {
    const data = image.subarray(k, k + BLOCK);
    const raw = [...data, ...u32le(base + k), 0, 0, 0, 0, 0, 0x05, 0];
    raw[raw.length - 1] = blockXor(raw);
    const m = encodeMessage(raw, 2 + HEADER.length + Math.ceil((raw.length * 8) / 7));
    parts.push(m);
    total += m.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The Demo unit's stock app image: a byte rule with "V1.02" where the version string goes. */
export function demoStockImage(): Uint8Array {
  const img = new Uint8Array(DEMO_IMAGE.n);
  for (let i = 0; i < img.length; i++) img[i] = (i * DEMO_IMAGE.mul + DEMO_IMAGE.add) & 0xff;
  for (let i = 0; i < 5; i++) img[VERSION_OFFSET + i] = DEMO_IMAGE.version.charCodeAt(i);
  return img;
}

/** The demo stock image with the V2.07 edits written in (what the Demo unit's NOR holds after a flash). */
export function demoV207Image(): Uint8Array {
  const img = demoStockImage();
  for (const [, at, , hex] of EDITS) img.set(fromHex(hex), at);
  return img;
}

/** The Demo unit's stock update file (for the Demo unit only: a real SR-18 refuses it by its SHA-256). */
export function demoStockFile(): Uint8Array {
  return buildUpdateFile(demoStockImage());
}

// ---- what the page may do with a file ----------------------------------------------------------------------------
export type FirmwareKind = "stock" | "v207" | "demo-stock" | "demo-v207" | "other";

export interface FirmwareFile {
  name: string;
  bytes: Uint8Array;
  sha: string;
  kind: FirmwareKind;
}

export async function identifyFile(name: string, bytes: Uint8Array): Promise<FirmwareFile> {
  const sha = await sha256Hex(bytes);
  const kind: FirmwareKind =
    sha === STOCK_SHA256
      ? "stock"
      : sha === V207_SHA256
        ? "v207"
        : sha === DEMO_STOCK_SHA256
          ? "demo-stock"
          : sha === DEMO_V207_SHA256
            ? "demo-v207"
            : "other";
  return { name, bytes, sha, kind };
}

/**
 * Build the V2.07 for this file: Alesis' stock 1.02 through `buildV207` (both SHA gates); the Demo unit's stock
 * file through the same edits unchecked, gated on the demo SHAs instead.
 */
export async function buildFor(file: FirmwareFile): Promise<Uint8Array> {
  if (file.kind === "stock") return buildV207(file.bytes);
  if (file.kind === "demo-stock") {
    const out = await applyEdits(file.bytes, UNCHECKED_EDITS);
    if ((await sha256Hex(out)) !== DEMO_V207_SHA256) throw new FirmwareError("the demo V2.07 did not come out as expected");
    return out;
  }
  throw new FirmwareError("only a stock 1.02 update file can be built into V2.07");
}

/**
 * May these bytes be sent to this unit? A real SR-18 takes exactly Alesis' stock 1.02 or the V2.07 build, by
 * SHA-256; the Demo unit takes those and its own demo files. Returns null when it may, or why not.
 */
export async function refuseToSend(bytes: Uint8Array, demoUnit: boolean): Promise<string | null> {
  const sha = await sha256Hex(bytes);
  if (sha === STOCK_SHA256 || sha === V207_SHA256) return null;
  if (sha === DEMO_STOCK_SHA256 || sha === DEMO_V207_SHA256) {
    return demoUnit
      ? null
      : "This is the page's made-up demo firmware, for the Demo unit only. It is not Alesis' firmware: a real SR-18 " +
          "flashed with it would not start. Refused.";
  }
  return `This file is neither Alesis' stock 1.02 nor V2.07 (SHA-256 ${sha.slice(0, 16)}…). Refused.`;
}
