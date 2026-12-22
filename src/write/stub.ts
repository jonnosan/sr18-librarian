/**
 * Our RAM stub, FLASHWRITE (656 bytes of Blackfin code written for jtx-remote, MIT; not Alesis code), and the
 * addresses it lives at. The monitor pokes it to 0x425D00 and runs it with `call`; its parameters are four
 * little-endian u32s at 0x426000 (code, offset, source, length).
 *
 * Ops: 0 erase a 128 KB NOR sector, 3 program a RAM buffer into it, 4 copy a NOR range to RAM, 5 hash a range,
 * 6 write the serial flash, 7 read it, 8 call a firmware function, 0x7F do nothing.
 * Port of jtx-remote `sr18_writer.py`: its constants, and (M2) `loadWriter`, `op`, `norHash`, `ramHash` and
 * `ensureWriter`; the parity vectors in vectors/stub.json hold their frames to the Python's. The sector writer
 * (pokeImage, rmwSector, install) comes with M4.
 */
import { fromHex } from "../core/wire";

export const FLASHWRITE = fromHex(
  "00e80000e3050de100604de142002ca06da000e1000040e1002028501832040c1c18086004083a18106004081418186004085c1820600408" +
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

export const FW_CODE = 0x00425d00;
export const FW_PARAMS = 0x00426000;
export const FW_PARAMS_END = 0x00426010;
/** The staging gap: from the end of the sequencer's event pool to 2 MB, unused by the firmware. */
export const STAGING_LO = 0x001f35b8;
export const STAGING_HI = 0x00200000;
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

export const SECTOR = 0x20000; // 128 KB NOR sector
export const SOUNDROM_LO = 0x80000;

// The panel and the RAM the writer reads (runtime addresses, from the firmware).
export const SCREEN = 0x0042eb30;
export const FILESYS_PTR = 0x0042ebe0;
export const RUNNING = 0x0042ee54;
export const CUR_PLAYER = 0x0042ee84;
export const SONG_MGR = 0x0042ef2c;
export const REFUSED_KEYS = new Set([0x09]); // RECORD SETUP froze the unit, twice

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

function u32s(...vs: number[]): number[] {
  const out: number[] = [];
  for (const v of vs) {
    const x = v >>> 0;
    out.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff);
  }
  return out;
}

/** Poke the stub into RAM at FW_CODE (14 pokes of up to 48 bytes; they do not count towards the 6-poke rule). */
export async function loadWriter(d: StubHost): Promise<void> {
  await d.poke(FW_CODE, FLASHWRITE);
}

/** One stub call: the four parameters poked to FW_PARAMS, then `call` FW_CODE. Its d0. */
export async function op(d: StubHost, code: number, off = 0, src = 0, n = 0, timeoutMs?: number): Promise<number> {
  await d.poke(FW_PARAMS, u32s(code, off, src, n));
  if (timeoutMs === undefined) return d.call(FW_CODE);
  const old = d.replyTimeoutMs;
  d.replyTimeoutMs = timeoutMs;
  try {
    return await d.call(FW_CODE);
  } finally {
    d.replyTimeoutMs = old;
  }
}

/** The unit's hash16 of `length` bytes at absolute NOR offset `sabs` (the bank latched just before). */
export async function norHash(d: StubHost, sabs: number, length = SECTOR): Promise<number> {
  await d.selectBank(Math.floor(sabs / BANK));
  return op(d, OP_HASH, 0, WINDOW + (sabs % BANK), length);
}

/** The unit's hash16 of `length` bytes of RAM at `addr` (an odd length hashes one byte less, as the stub does). */
export function ramHash(d: StubHost, addr: number, length: number): Promise<number> {
  return op(d, OP_HASH, 0, addr, length);
}

/**
 * Load the stub unless it is in RAM already (peeked back): a power-cycle in the middle of a job loses it, and
 * calling the stub when it is not there crashes the unit.
 */
export async function ensureWriter(d: StubHost): Promise<void> {
  const got = await d.peek(FW_CODE, FLASHWRITE.length);
  if (got.length !== FLASHWRITE.length || got.some((b, i) => b !== FLASHWRITE[i])) await loadWriter(d);
}
