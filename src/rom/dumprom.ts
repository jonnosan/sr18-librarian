/**
 * Copy the 32 MB NOR into a DumpStore, 1 MB a bank, read only (the bank latch is the one write; the stub is loaded
 * into RAM and run for its hash). Port of jtx-remote `sr18_writer.dump_rom` (with `_read_sector`, `_sector_ok`,
 * `ensure_writer`): the same frames in the same order, which vectors/dump.json checks byte for byte.
 *
 * - Each bank is read in 16 KB pieces, the latch selected before each piece, each piece written at its offset in
 *   `bank_NN.part` and flushed as it arrives.
 * - Peek replies carry no checksum, so each 128 KB sector is checked on the unit once it is in: the stub's hash of
 *   the sector (op 5) must equal hash16 of the bytes received, else the sector is read again (READ_TRIES reads in
 *   all, then DumpError, the `.part` cut back to the sector's start).
 * - Resumable: a whole bank file is skipped; a `.part` is carried on from its end (its whole sectors are checked on
 *   the unit first, the one it stopped in when it is complete).
 * - Bank 0 is latched again at the end, whatever happened. When all 32 banks are there, SHA256SUMS is written.
 *
 * Added for the page: `progress` (awaited, so the page can yield), `shouldStop` (a pause, checked before each
 * piece; it throws DumpPaused and the next run carries on) and `beforeBank` (awaited before each bank that is read,
 * not one skipped; what it throws stops the dump: the page checks there that the unit is not playing). Without
 * them the frames are jtx-remote's.
 */
import { hash16 } from "../write/hash";
import { BANK, SECTOR, WINDOW, ensureWriter, norHash, type StubHost } from "../write/stub";
import { NUM_BANKS, SUMS, binName, isBankBin, partName, type DumpStore } from "./dumpstore";
import { sumsText } from "./sums";

export const PIECE_READ = 0x4000;
export const READ_TRIES = 3; // reads of one sector (the first and two re-reads) before dumpRom gives up

export class DumpError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "DumpError";
  }
}

export class DumpPaused extends Error {
  constructor() {
    super("paused; run it again to carry on");
    this.name = "DumpPaused";
  }
}

export type DumpEvent =
  | { kind: "piece"; bank: number; at: number; bytes: number }
  | { kind: "checked"; bank: number; sector: number }
  | { kind: "reread"; bank: number; sector: number; tries: number }
  | { kind: "skip"; bank: number }
  | { kind: "bank-start"; bank: number; have: number }
  | { kind: "bank-done"; bank: number }
  | { kind: "sums" };

export interface DumpProgress {
  event: DumpEvent;
  /** Bytes read from the unit in this run. */
  got: number;
  /** Milliseconds since this run started. */
  elapsedMs: number;
}

export interface DumpOptions {
  banks?: Iterable<number>;
  /** A dump made already: each 16 KB piece is compared with it as it arrives (said in the log only). */
  compare?: DumpStore;
  log?: (line: string) => void;
  progress?: (p: DumpProgress) => void | Promise<void>;
  shouldStop?: () => boolean;
  /** Called before each bank that is read (not a skipped one); a throw stops the dump (bank 0 latched again). */
  beforeBank?: (bank: number) => Promise<void>;
  now?: () => number;
  /** The bytes read of each bank (jtx-remote's tests patch W.BANK the same way); 1 MB on a unit. */
  bankBytes?: number;
}

function hx(n: number, width: number): string {
  return "0x" + n.toString(16).padStart(width - 2, "0");
}

function b2(b: number): string {
  return String(b).padStart(2, "0");
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export async function dumpRom(d: StubHost, store: DumpStore, opts: DumpOptions = {}): Promise<void> {
  const banks = [...(opts.banks ?? Array.from({ length: NUM_BANKS }, (_, i) => i))];
  const bankBytes = opts.bankBytes ?? BANK;
  const log = opts.log ?? (() => {});
  const now = opts.now ?? (() => performance.now());
  const t0 = now();
  let got = 0;
  const sector = Math.min(SECTOR, bankBytes);
  const tell = async (event: DumpEvent) => {
    if (opts.progress) await opts.progress({ event, got, elapsedMs: now() - t0 });
  };

  const readSector = async (b: number, s: number, n: number, part: string, done: string): Promise<Uint8Array> => {
    const out = new Uint8Array(n);
    let at = 0;
    for (let off = s; off < s + n; off += PIECE_READ) {
      if (opts.shouldStop?.()) throw new DumpPaused();
      await d.selectBank(b);
      const data = await d.peek(WINDOW + off, Math.min(PIECE_READ, s + n - off));
      await store.write(part, off, data);
      out.set(data, at);
      at += data.length;
      got += data.length;
      let same = "";
      if (opts.compare && (await opts.compare.size(done)) !== null) {
        const ref = await opts.compare.read(done, off, data.length);
        same = ref.length === data.length && ref.every((x, i) => x === data[i]) ? ", same as the dump" : ", DIFFERS from the dump";
      }
      const rate = got / Math.max((now() - t0) / 1000, 1e-6);
      log(`  bank ${b2(b)}  ${hx(off + data.length, 8)} of ${hx(bankBytes, 8)}  (${(rate / 1024).toFixed(1)} KB/s${same})`);
      await tell({ kind: "piece", bank: b, at: off + data.length, bytes: data.length });
    }
    return out.subarray(0, at);
  };

  const sectorOk = async (b: number, s: number, data: Uint8Array): Promise<boolean> => {
    await ensureWriter(d);
    return (await norHash(d, b * BANK + s, data.length)) === hash16(data);
  };

  try {
    for (const b of banks) {
      const done = binName(b);
      if ((await store.size(done)) === bankBytes) {
        await tell({ kind: "skip", bank: b });
        continue;
      }
      if (opts.beforeBank) await opts.beforeBank(b);
      const part = partName(b);
      await store.touch(part);
      const have = (await store.size(part)) ?? 0;
      await tell({ kind: "bank-start", bank: b, have });
      for (let s = 0; s < bankBytes; s += sector) {
        let data: Uint8Array;
        if (s + sector <= have) {
          data = await store.read(part, s, sector); // read by an earlier run: check it on the unit
        } else {
          data = await store.read(part, s, Math.max(0, have - s)); // carry on from where the .part ends
          data = concat(data, await readSector(b, s + data.length, sector - data.length, part, done));
        }
        let tries = 1;
        while (!(await sectorOk(b, s, data))) {
          if (tries >= READ_TRIES) {
            await store.truncate(part, s);
            throw new DumpError(
              `bank ${b2(b)} sector ${hx(s, 7)}: the unit's hash still differs from the bytes received after ` +
                `${READ_TRIES} reads; the .part ends before it. Run it again.`,
            );
          }
          log(`  bank ${b2(b)}  sector ${hx(s, 7)}: the unit's hash differs from the bytes received; reading it again`);
          await tell({ kind: "reread", bank: b, sector: s, tries });
          data = await readSector(b, s, sector, part, done);
          tries++;
        }
        log(`  bank ${b2(b)}  sector ${hx(s, 7)} checked on the unit`);
        await tell({ kind: "checked", bank: b, sector: s });
      }
      await store.rename(part, done);
      log(`bank ${b2(b)} done`);
      await tell({ kind: "bank-done", bank: b });
    }
  } finally {
    await d.selectBank(0);
  }
  const files = (await store.list()).filter(isBankBin);
  if (files.length === NUM_BANKS) {
    await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
    log(`all ${NUM_BANKS} banks copied; SHA256SUMS written`);
    await tell({ kind: "sums" });
  }
}
