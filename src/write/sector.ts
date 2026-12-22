/**
 * One 128 KB sound-ROM sector rewritten on the unit, read-modify-write: check the sector hashes as `base` (else
 * nothing is erased), erase it, then 32 KB at a time stage the new bytes in RAM (poking only the 48-byte chunks that
 * differ from what the buffer already holds), check the RAM hash, program, check the flash hash; finally check the
 * whole sector. A stop after the erase leaves the sector part-written: run it again (the caller then reads back what
 * is there as the new base) or rebuild it from the dump (Recovery). Port of jtx-remote `sr18_writer.rmw_sector`;
 * vectors/rmw.json holds its frames to the Python's for both stubs.
 *
 * With the v2 stub (UNTESTED ON A UNIT) the offsets are absolute and the host never writes the latch; its first act
 * on a sector, the hash before the erase, goes through the same latch code as the erase, so a stub that latched the
 * wrong bank would fail that check and erase nothing.
 */
import { hash16 } from "./hash";
import {
  BANK,
  BUF,
  OP_COPY,
  OP_ERASE,
  OP_PROGRAM_BUF,
  SECTOR,
  SOUNDROM_LO,
  STAGE,
  V1,
  V2,
  V2_ERRORS,
  WriteError,
  norHash,
  op,
  pokeImage,
  ramHash,
  v2op,
  type Stub,
  type StubHost,
} from "./stub";

export const hx = (n: number): string => "0x" + n.toString(16);
/** Python's f"{n:#09x}". */
export const hx9 = (n: number): string => "0x" + n.toString(16).padStart(7, "0");

/** What a write tells its journal about a sector, before the erase and once it is verified. */
export interface SectorNote {
  sector: number;
  base: number; // hash16 of what was there
  target: number; // hash16 of what is being written
  state: "erasing" | "written";
}

export interface SectorOptions {
  log?: (line: string) => void;
  stub?: Stub;
  /** Seconds, for the log's timings (the sim's clock in the tests). */
  clock?: () => number;
  journal?: (note: SectorNote) => Promise<void> | void;
  /** Checked before each 32 KB piece: true stops the job there (the sector is then part-written). */
  shouldStop?: () => boolean;
  progress?: (sector: number, piece: number) => Promise<void> | void;
}

export const wallClock = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now()) / 1000;

const isErased = (b: Uint8Array) => b.every((x) => x === 0xff);

export class WriteStopped extends WriteError {
  constructor(msg: string) {
    super(msg);
    this.name = "WriteStopped";
  }
}

/** Rewrite the sector at `sabs` from `base` (what is there now) to `sect`. */
export async function rmwSector(d: StubHost, sabs: number, sect: Uint8Array, base: Uint8Array, opts: SectorOptions = {}): Promise<void> {
  const stub = opts.stub ?? V1;
  const log = opts.log ?? (() => {});
  const clock = opts.clock ?? wallClock;
  if (sabs < SOUNDROM_LO || sabs % SECTOR) throw new WriteError(`${hx(sabs)}: not a sound-ROM sector; refused`);
  const t0 = clock();
  const within = sabs % BANK;
  const h = await norHash(d, sabs, SECTOR, stub);
  if (h !== hash16(base)) {
    const why = stub === V2 && V2_ERRORS.has(h) ? ` (the stub says: ${V2_ERRORS.get(h)})` : "";
    throw new WriteError(`${hx(sabs)}: the sector is not what was expected there. Nothing erased.${why}`);
  }
  if (stub === V2) await v2op(d, `${hx(sabs)}: copy`, OP_COPY, sabs, BUF, STAGE);
  else {
    await d.selectBank(Math.floor(sabs / BANK));
    await op(d, OP_COPY, within, BUF, STAGE); // the buffer starts as the sector's first piece
  }
  let held = base.subarray(0, STAGE);
  let n = 0;
  await opts.journal?.({ sector: sabs, base: hash16(base), target: hash16(sect), state: "erasing" });
  if (stub === V2) await v2op(d, `${hx(sabs)}: erase (nothing erased if refused)`, OP_ERASE, sabs, 0, 0, 10_000);
  else {
    await d.selectBank(Math.floor(sabs / BANK));
    await op(d, OP_ERASE, within, 0, 0, 10_000);
  }
  for (let o = 0; o < SECTOR; o += STAGE) {
    const piece = sect.subarray(o, o + STAGE);
    if (isErased(piece)) continue; // an erased piece already reads 0xFF
    if (opts.shouldStop?.()) throw new WriteStopped(`${hx(sabs + o)}: stopped; the sector is part-written. Run it again.`);
    n += await pokeImage(d, BUF, piece, held, stub);
    held = piece;
    if ((await ramHash(d, BUF, STAGE, stub)) !== hash16(piece)) {
      throw new WriteError(`${hx(sabs + o)}: the staged piece did not land; the sector is part-written. Run it again.`);
    }
    if (stub === V2) {
      await v2op(d, `${hx(sabs + o)}: program; the sector is part-written. Run it again`, OP_PROGRAM_BUF, sabs + o, BUF, STAGE, 15_000);
    } else {
      await d.selectBank(Math.floor(sabs / BANK));
      await op(d, OP_PROGRAM_BUF, within + o, BUF, STAGE, 15_000);
    }
    if ((await norHash(d, sabs + o, STAGE, stub)) !== hash16(piece)) {
      throw new WriteError(
        `${hx(sabs + o)}: VERIFY FAILED after programming; the sector is part-written. Run it again, or rebuild it ` +
          `from the dump (build-recovery / send-recovery).`,
      );
    }
    await opts.progress?.(sabs, o / STAGE);
  }
  if ((await norHash(d, sabs, SECTOR, stub)) !== hash16(sect)) {
    throw new WriteError(
      `${hx(sabs)}: VERIFY FAILED for the whole sector. Run it again, or rebuild it from the dump (build-recovery / send-recovery).`,
    );
  }
  await opts.journal?.({ sector: sabs, base: hash16(base), target: hash16(sect), state: "written" });
  log(`  ${hx9(sabs)}: ${n} chunk(s) poked, programmed, verified (${(clock() - t0).toFixed(0)} s)`);
}
