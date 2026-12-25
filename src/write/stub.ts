/**
 * Our two RAM stubs (Blackfin code written for jtx-remote, MIT; not Alesis code) and the addresses they live at.
 * The monitor pokes a stub into RAM and runs it with `call`; its parameters are four little-endian u32s at 0x1FD400
 * (code, offset, source, length).
 *
 * Both stubs, their parameters, the staging buffer and the 0xFF page sit in `GAP`, a stretch of RAM the firmware never
 * uses (the end of the sequencer's event pool, 0x1F35B8, up to 2 MB). Never in the app's loaded data block
 * (`APP_DATA`, 0x425270-0x42E6E2, and its mirror 2 MB up): that is assert text but also the menu pages' `switch` jump
 * tables. Until 23 Dec 2026 v1 sat at 0x425D00 and its params at 0x426000, in that block, so opening a menu page
 * (RECORD SETUP, most of SYSTEM SETUP) with v1 loaded jumped into the stub's bytes and froze the unit (read from the
 * code; the hang matched; the stubs' current place is untested on a unit: claim `stub.gap-place` in src/tested.ts). Nothing of ours is poked into APP_DATA.
 *
 * - **FLASHWRITE (v1)**, 656 bytes at 0x1FD000, the default: it has written every sector so far. Its NOR offsets are
 *   relative to the bank the host latched just before the call. Playing a sample re-latches the bank, so a note
 *   between the latch poke and the call moves an erase or a program to another bank: keep the sequencer stopped
 *   and every other MIDI source unplugged.
 * - **FLASHWRITE_V2**, 1016 bytes at 0x1FC000, **UNTESTED ON A UNIT** (claim `stub.v2`): absolute NOR offsets; per op (and per 32-byte
 *   page) it masks interrupts, waits for the sample DMA to stop, writes the latch itself, and puts it back to what
 *   the app's mapper believes. It refuses (touching nothing) any erase, program or copy below 0x80000, past 32 MB or
 *   across a 1 MB bank, and answers a version op (0x7E -> V2_SIG; v1 answers 0).
 *
 * Ops: 0 erase a 128 KB NOR sector, 3 program a RAM buffer into it, 4 copy a NOR range to RAM, 5 hash a range,
 * 6 write the serial flash, 7 read it, 8 call a firmware function, 9 (v2) hash NOR at an absolute offset, 0x7E (v2)
 * version, 0x7F do nothing.
 * Port of jtx-remote `sr18_writer.py`: its constants, `loadWriter`, `op`, `norHash`, `ramHash`, `ensureWriter`,
 * `pokeImage` and `peekSector`; vectors/stub.json and vectors/write_stub.json hold their frames to the Python's.
 */
import { MON_MAX_POKE, fromHex } from "../core/wire";
import { hash16 } from "./hash";

export const FLASHWRITE = fromHex(
  "00e80000e3050de100d44de11f002ca06da000e1000040e1002028501832040c1c18086004083a18106004081418186004085c1820600408" +
  "8c1828600408921830600408a31838600408c01840600408c818cf209100cd20370000e3e40020e1aa0000e3cc0020e1550000e3d20020e1" +
  "800000e3c40020e1aa0000e3c00020e1550000e3c6008061189700e3e40000e3ea0000e3d4004700ac20370000e3c30020e1aa0000e3ab00" +
  "20e1550000e3b1002861189700e3cf00eea00630f867189700e3c900a9ac53321630020c051808941096fa67fb2f4861189700e3bc0000e3" +
  "c20000e3ac00470084206ca0a9aceea00561060c7e1800e1000040e1002020501832370000e38f0020e1aa0000e3770020e1550000e37d00" +
  "2861189700e39b007860189700e3970053328260020c051808941096fa67fb2f4861189700e38b0000e3910000e37b0047002c51ae53d22f" +
  "a9aceea00e4e060c4c1818940896fe67fb2fa9aceea00e4e00e1051540e10000060c0818099482c6288410500850fe67f82fa30501e80000" +
  "10006ca0aea0eda082c60d8f0d4f4d4e050c2b1806300c3002e1000142e1000009e1ee0049e10100a66f6100666c00e1000140e100000451" +
  "070c02108651fd67e82fa8a069a0eaa009e1ccfe49e10000a66f6100666c092069aca8a0e9a00260a66f6100666cca2f0060a30501e80000" +
  "1000670108e1aa0a48e10020009700e3260027011000670108e1540548e10020009700e31c002701100008e1080748e1c0ff0860009708e1" +
  "140048e1c0ff0091100008e1040748e1c0ff0860009708e1140048e1c0ff0091100003e1000443e10000fb67030cfe13100001e1ffff41e1" +
  "1000189508e1140048e1c0ff03911a9523e1400018549a5410080518f967010c0218f02f10000000",
);

/** FLASHWRITE v2 (UNTESTED ON A UNIT): the same params block and op numbers, absolute NOR offsets. */
export const FLASHWRITE_V2 = fromHex(
  "00e80000e3050de100d44de11f002ca06da0eea0040c3018186004086d1820600408b01828600408f3183060040803193860040820194060" +
  "0408281948600408c11820e17e0004080818086004080a181060040807182d2100e1020040e15746e62000e1050040e1d0bae12000e10200" +
  "40e1d0badc2000e1ffff40e101000554000cf51306e1000046e1020000e1000040e1080000e31301000cc910370000e34c01000cfb100530" +
  "00e3270100e36b0120e1aa0000e3530120e1550000e3590120e1800000e34b0120e1aa0000e3470120e1550000e34d018061189700e36b01" +
  "00e37101303000e35a0100e31a014700060cda10de203556f9600854000cb71300e1000040e1080000e3d900000c8f10a9ac0460060c3318" +
  "370000e30e01000cbd10053000e3e90000e32d0120e1aa0000e3150120e1550000e31b012861189700e339017860189700e3350153328260" +
  "020c051808941096fa67fb2f4861189700e3290100e32f01045700e3180100e3d8004700006145518653cd2f040c9410982008600654000c" +
  "721300e1000040e1080000e39400000c4a10a9ac0e4e370000e3cb00000c7a10053000e3a600060c051818940896fe67fb2f00e3b2004700" +
  "782008600654000c5213006000e37700000c2d10370000e3b000000c5f10053000e38b004b320e4e00e1051540e10000060c0818099482c6" +
  "288410500850fe67f82f283000e38d00470005301020a9ac0e4e00e1051540e10000060c0818099482c6288410500850fe67f82fa30501e8" +
  "000010006ca0aea0eda082c60d8f0d4f4d4e050c361806300c3002e1000142e1000009e1ee0049e10100a66f6100666c00e1000140e10000" +
  "0451070c02108651fd67e82fa8a069a0eaa009e1ccfe49e10000a66f6100666c142069aca8a0e9a00260a66f6100666cca2f470000e10400" +
  "40e1d0bac42f00e1030040e1d0babf2f0060a30501e800001000850918187550a909151802e1000042e100028a090f1801e1ffff41e10f00" +
  "4d54715002e1000042e110008a0903180060100000e1010040e1d0ba100001e1ffff41e10f00485402e1000042e1002051501932a04e404f" +
  "08e1000048e1102000972400100008e1a87748e180ff009108e1000048e1102000972400100001e1ffff41e1000008e1280e48e1c0ff4260" +
  "00951054000c0518f967010cfa1308601000670108e1aa0a48e10020009700e3260027011000670108e1540548e10020009700e31c002701" +
  "100008e1080748e1c0ff0860009708e1140048e1c0ff0091100008e1040748e1c0ff0860009708e1140048e1c0ff0091100003e1000443e1" +
  "0000fb67030cfe13100001e1ffff41e11000189508e1140048e1c0ff03911a9523e1400018549a5410080618f967010cf113086010000060" +
  "1000000002005746",
);

/** Where v1 is poked and called (in GAP; untested there on a unit). */
export const FW_CODE = 0x001fd000;
/** Where v2 is poked and called: in GAP, just above the 32 KB staging buffer (untested). */
export const FW_CODE_V2 = 0x001fc000;
/** Op 0x7E's answer on v2 ("FW" 2); v1 answers its unknown-op 0. */
export const V2_SIG = 0x46570002;
export const E_RANGE = 0xbad00001;
export const E_ALIGN = 0xbad00002;
export const E_TIMEOUT = 0xbad00003;
export const E_BUSY = 0xbad00004;
export const E_OP = 0xbad00005;
export const V2_ERRORS: ReadonlyMap<number, string> = new Map([
  [E_RANGE, "refused: below the sound ROM, past 32 MB or across a bank (nothing touched)"],
  [E_ALIGN, "refused: misaligned offset or length (nothing touched)"],
  [E_TIMEOUT, "the flash chip was still busy at the poll limit"],
  [E_BUSY, "the sample DMA never stopped (nothing touched by this page or sector)"],
  [E_OP, "not a v2 op (v1's page program and reboot are gone)"],
]);
/** The four parameters' block. Built into both stubs (their P5 is loaded with it right after the prologue). */
export const FW_PARAMS = 0x001fd400;
export const FW_PARAMS_END = 0x001fd410;
/** The free gap (jtx-remote `GAP`): from the end of the sequencer's event pool to 2 MB, unused by the firmware. */
export const STAGING_LO = 0x001f35b8;
export const STAGING_HI = 0x00200000;
export const GAP = [STAGING_LO, STAGING_HI] as const;
/** The app's loaded data block (live switch tables; the V2.07 monitor's own code is in it too): never poked. */
export const APP_DATA = [0x00425270, 0x0042e6e2] as const;
/** The same bytes seen 2 MB up (the SDRAM mirrors its lower 2 MB). */
export const APP_DATA_MIRROR = [0x00625270, 0x0062e6e2] as const;

/** Does a write of `length` bytes at `addr` touch the app's data block or its mirror? */
export function inAppData(addr: number, length: number): boolean {
  const n = Math.max(length, 1);
  return [APP_DATA, APP_DATA_MIRROR].some(([lo, hi]) => addr < hi && addr + n > lo);
}
export const BUF = 0x001f4000;
export const STAGE = 0x8000;
export const RUN = 6; // pokes between calls, at most (the writer's policy)

export const OP_ERASE = 0;
export const OP_PROGRAM_BUF = 3;
export const OP_COPY = 4;
export const OP_HASH = 5;
export const OP_SF_WRITE = 6;
export const OP_SF_READ = 7;
export const OP_CALL = 8;
export const OP_NOP = 0x7f;
export const OP_NOR_HASH = 9; // v2 only: hash NOR at an absolute offset
export const OP_VERSION = 0x7e; // v2 only: the stub's version

export const SECTOR = 0x20000; // 128 KB NOR sector
export const SOUNDROM_LO = 0x80000;
export const TOC_SECTOR = 0x80000; // the sound directory's sector: written last
export const NOR_END = 0x2000000;
/** A 256-byte page of 0xFF for filling the user memory; also in the staging gap. */
export const FF_PAGE_AT = 0x001fff00;
export const SF_PAGE = 256;
export const FILL = 0x80000000; // OP_SF_WRITE: n | FILL repeats the 256-byte page at src

// The panel and the RAM the writer reads (runtime addresses, from the firmware).
export const SCREEN = 0x0042eb30;
export const FILESYS_PTR = 0x0042ebe0;
export const RUNNING = 0x0042ee54;
export const CUR_PLAYER = 0x0042ee84;
export const SONG_MGR = 0x0042ef2c;
// RECORD SETUP froze the unit, twice: very likely through v1's old place in APP_DATA (its first page jumps through a
// table there). The stub has moved; until RECORD SETUP is tried on a unit, still refused.
export const REFUSED_KEYS = new Set([0x09]);
// The panel routines the stub's op 8 calls (the sim models START, STOP, CONTINUE and the key broadcast).
export const BROADCAST = 0xffa09a8c;
export const KEY_DOWN = 0x200000;
export const KEY_UP = 0x200001;
export const LOCATE = 0x000153a0;
export const START = 0x00015276;
export const STOP = 0x0001530e;
export const CONTINUE = 0x0001534e;
/**
 * The panel's keys (jtx-remote `KEYS`): the firmware's own key numbers, one name per code. 49 and 50 (START, COUNT)
 * are footswitch inputs, not keys, so they are not here. 19 is PLAY (the PLAY (PAUSE) key) and 20 STOP, as the boot
 * loader's key table names them: on a unit (24 Dec 2026) 19 pressed while playing pauses it and pressed again resumes
 * where it paused; on a stopped unit it starts a pattern, or a song from its top (step 000); 20 stops it, and the next
 * PLAY starts the song from its top again (claim `play.song-from-top`). Only TESTED_KEYS have been seen to work on a
 * unit (each key's claim is in src/tested.ts); RECSET (9, RECORD SETUP) is refused.
 */
export const KEYS: Readonly<Record<string, number>> = {
  PRESET: 1, SONG: 2, NUM1: 3, NUM2: 4, NUM3: 5, NUM4: 6, NUM5: 7, DEC: 8, RECSET: 9, DRUMSET: 10,
  NUM6: 11, NUM7: 12, NUM8: 13, NUM9: 14, NUM0: 15, INC: 16, EFFECTS: 17, ERASE: 18, PLAY: 19, STOP: 20,
  A: 21, B: 22, FILL: 23, SAVE: 24, SYSSET: 25, PAGE_RIGHT: 26,
  PAD7: 27, PAD8: 28, PAD9: 29, PAD10: 30, PAD11: 31, PAD12: 32, STEPEDIT: 33, PAGE_LEFT: 34,
  PAD1: 35, PAD2: 36, PAD3: 37, PAD4: 38, PAD5: 39, PAD6: 40,
  REC: 41, TAP: 42, DRUM: 43, PERC: 44, BASS: 45, PATPLAY: 46, ROLL: 47, MUTE: 48,
};
export const KEY_NAMES: ReadonlyMap<number, string> = new Map(Object.entries(KEYS).map(([k, v]) => [v, k]));
/** Keys tried on a unit: derived from the `key:N` claims in src/tested.ts (mark them tested there). */
export { TESTED_KEYS } from "../tested";

// -- the stub's ops over the monitor (jtx-remote sr18_writer.py: load_writer, op, nor_hash, ram_hash, ensure_writer)
export const BANK = 0x100000; // one NOR bank, as the writer names it
export const WINDOW = 0x20000000; // where the latched bank is mapped
export const DESC = 0x124; // a sound's keymap (MSAMPTBL descriptor) bytes

/** What the stub's ops need of the driver: `SR18` has all of it. */
export interface StubHost {
  replyTimeoutMs: number;
  peek(addr: number, length: number): Promise<Uint8Array>;
  poke(addr: number, data: ArrayLike<number>): Promise<void>;
  call(target: number): Promise<number>;
  selectBank(bank: number): Promise<void>;
}

export class WriteError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "WriteError";
  }
}

/** Which RAM stub a write uses: v1 (bank-relative offsets; the host latches) or v2 (absolute; the stub latches). */
export interface Stub {
  readonly version: 1 | 2;
  readonly code: Uint8Array;
  readonly at: number;
}

export const V1: Stub = { version: 1, code: FLASHWRITE, at: FW_CODE };
/** UNTESTED ON A UNIT: only when asked for. */
export const V2: Stub = { version: 2, code: FLASHWRITE_V2, at: FW_CODE_V2 };
export const STUBS: Readonly<Record<"v1" | "v2", Stub>> = { v1: V1, v2: V2 };
/** The default stub, one setting for the whole page: v1 until V9 (the absolute-offset stub) has run on a unit. */
export const DEFAULT_STUB: Stub = V1;

export function u32s(...vs: number[]): number[] {
  const out: number[] = [];
  for (const v of vs) {
    const x = v >>> 0;
    out.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff);
  }
  return out;
}

const hx = (n: number) => "0x" + n.toString(16);

/**
 * Poke the stub into RAM (v1: 14 pokes, v2: 22; a stub's own load does not count towards the 6-poke rule). v2 is
 * then asked its version: anything but V2_SIG means it is not running as built, and nothing more is done with it.
 */
export async function loadWriter(d: StubHost, stub: Stub = V1): Promise<void> {
  await d.poke(stub.at, stub.code);
  if (stub === V2 && (await op(d, OP_VERSION, 0, 0, 0, undefined, V2)) !== V2_SIG) {
    throw new WriteError("the v2 stub did not answer its version: not used");
  }
}

/** One stub call: the four parameters poked to FW_PARAMS, then `call` the stub. Its d0. */
export async function op(
  d: StubHost,
  code: number,
  off = 0,
  src = 0,
  n = 0,
  timeoutMs?: number,
  stub: Stub = V1,
): Promise<number> {
  await d.poke(FW_PARAMS, u32s(code, off, src, n));
  if (timeoutMs === undefined) return d.call(stub.at);
  const old = d.replyTimeoutMs;
  d.replyTimeoutMs = timeoutMs;
  try {
    return await d.call(stub.at);
  } finally {
    d.replyTimeoutMs = old;
  }
}

/** A v2 NOR op that answers 0 on success: an error code becomes a WriteError. */
export async function v2op(d: StubHost, what: string, code: number, off = 0, src = 0, n = 0, timeoutMs?: number): Promise<void> {
  const d0 = await op(d, code, off, src, n, timeoutMs, V2);
  if (d0) throw new WriteError(`${what}: ${V2_ERRORS.get(d0) ?? `d0 ${hx(d0)}`}`);
}

/**
 * The unit's hash16 of `length` bytes of NOR at the absolute offset `sabs` (one bank). v1: the host latches the bank
 * and hashes the window; v2: the stub does both with interrupts masked.
 */
export async function norHash(d: StubHost, sabs: number, length = SECTOR, stub: Stub = V1): Promise<number> {
  if (stub === V2) {
    if (sabs + length > NOR_END || (sabs % BANK) + length > BANK || length % 2) {
      throw new WriteError(`${hx(sabs)}+${hx(length)}: not within one bank of the NOR`);
    }
    return op(d, OP_NOR_HASH, sabs, 0, length, undefined, V2);
  }
  await d.selectBank(Math.floor(sabs / BANK));
  return op(d, OP_HASH, 0, WINDOW + (sabs % BANK), length);
}

/** The app's NOR offset (a firmware update's first block loads here). */
export const APP_AT = 0x20000;

/** A piece of the app that differs: [nor offset, length, the unit's hash, the image's hash]. */
export type AppPiece = [number, number, number, number];

/**
 * Did a firmware update land whole? jtx-remote `verify_app`: hash the app's NOR on the unit (`norHash`, read only)
 * in pieces of one 128 KB sector each from APP_AT (NOR address = APP_AT + offset in the decoded `image`; V2.07:
 * 0x20000+0x20000, 0x40000+0x20000, 0x60000+0xFFD0) and compare each with `hash16` of the same image bytes. Returns
 * the pieces that differ; empty = all landed (about 1.2 s on a unit). A mismatch means: send the WHOLE update
 * again, never a part (a block at a sector start erases that sector). Refuses, touching nothing, an image that is
 * empty, of odd length or past bank 0. The stub is loaded first (it writes only RAM).
 */
export async function verifyApp(d: StubHost, image: Uint8Array, stub: Stub = V2): Promise<AppPiece[]> {
  if (!image.length || image.length % 2) {
    throw new WriteError(`app image of ${image.length} bytes: hashed in 16-bit words, so it must be even and not empty`);
  }
  if (APP_AT + image.length > BANK) {
    throw new WriteError(`app image of ${hx(image.length)} bytes from ${hx(APP_AT)} runs past bank 0 (${hx(BANK)})`);
  }
  await loadWriter(d, stub);
  const bad: AppPiece[] = [];
  try {
    for (let o = 0; o < image.length; o += SECTOR) {
      const piece = image.subarray(o, o + SECTOR);
      const unit = await norHash(d, APP_AT + o, piece.length, stub);
      const want = hash16(piece);
      // v2 answers an error code in place of a hash (the sample DMA never stopped, a timeout): the check did not
      // run, which is not the firmware not landing (jtx-remote verify_app)
      if (stub === V2 && V2_ERRORS.has(unit) && unit !== want) {
        throw new WriteError(
          `${hx(APP_AT + o)}: the check did not run (${V2_ERRORS.get(unit)}); nothing is known about the firmware yet: ` +
            "stop the unit, let any sound end, and check again",
        );
      }
      if (unit !== want) bad.push([APP_AT + o, piece.length, unit, want]);
    }
  } finally {
    if (stub === V1) await d.selectBank(0);
  }
  return bad;
}

/** The unit's hash16 of `length` bytes of RAM at `addr` (an odd length hashes one byte less, as the stub does). */
export function ramHash(d: StubHost, addr: number, length: number, stub: Stub = V1): Promise<number> {
  return op(d, OP_HASH, 0, addr, length, undefined, stub);
}

/** Poke `data` at `addr` (only the 48-byte chunks that differ from `base`, if given), a bare call every RUN pokes. */
export async function pokeImage(
  d: StubHost,
  addr: number,
  data: Uint8Array,
  base: Uint8Array | null = null,
  stub: Stub = V1,
): Promise<number> {
  if (!(BUF <= addr && addr + data.length <= GAP[1])) {
    throw new WriteError(`${hx(addr)}+${data.length}: outside the staging gap; refused`);
  }
  const over = (lo: number, n: number) => addr < lo + n && addr + data.length > lo;
  if (over(FW_CODE, FLASHWRITE.length) || over(FW_PARAMS, FW_PARAMS_END - FW_PARAMS)) {
    throw new WriteError(`${hx(addr)}+${data.length}: over the v1 stub or the params; refused`);
  }
  if (stub === V2 && over(FW_CODE_V2, FLASHWRITE_V2.length)) {
    throw new WriteError(`${hx(addr)}+${data.length}: over the v2 stub; refused`);
  }
  await op(d, OP_NOP, 0, 0, 0, undefined, stub);
  let n = 0;
  for (let i = 0; i < data.length; i += MON_MAX_POKE) {
    const chunk = data.subarray(i, i + MON_MAX_POKE);
    if (base !== null && sameBytes(chunk, base.subarray(i, i + MON_MAX_POKE))) continue;
    await d.poke(addr + i, chunk);
    n++;
    if (n % RUN === 0) await d.call(stub.at);
  }
  return n;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Read NOR back over MIDI. v1 latches the bank from the host and peeks the window; v2 has the stub copy each 32 KB
 * piece into the staging buffer (op 4) and peeks that, so the host never writes the latch.
 */
export async function peekSector(d: StubHost, sabs: number, length = SECTOR, stub: Stub = V1): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let at = 0;
  const put = (b: Uint8Array) => {
    out.set(b.subarray(0, length - at), at);
    at += b.length;
  };
  if (stub === V2) {
    for (let o = 0; o < length; o += STAGE) {
      const k = Math.min(STAGE, length - o);
      await v2op(d, `${hx(sabs + o)}: copy`, OP_COPY, sabs + o, BUF, k);
      for (let p = 0; p < k; p += 480) put(await d.peek(BUF + p, Math.min(480, k - p)));
    }
    return out.subarray(0, at);
  }
  await d.selectBank(Math.floor(sabs / BANK));
  for (let off = 0; off < length; off += 480) put(await d.peek(WINDOW + (sabs % BANK) + off, Math.min(480, length - off)));
  return out.subarray(0, at);
}

/** Is the unit playing (a pattern or song running)? jtx-remote `Panel.running`: one peek of its run flag. */
export async function running(d: StubHost): Promise<boolean> {
  return (await d.peek(RUNNING, 1))[0] !== 0;
}

/**
 * Load the stub (v1) unless it is in RAM already (peeked back): a power-cycle in the middle of a job loses it, and
 * calling the stub when it is not there crashes the unit.
 */
export async function ensureWriter(d: StubHost): Promise<void> {
  const got = await d.peek(FW_CODE, FLASHWRITE.length);
  if (got.length !== FLASHWRITE.length || got.some((b, i) => b !== FLASHWRITE[i])) await loadWriter(d);
}
