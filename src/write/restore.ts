/**
 * The user memory written straight into the serial flash (what the unit's SysEx restore does, without RESTORE mode
 * at the panel), 0xFF over the rest, read back and hashed; the unit mounts it at the next power-on. Port of
 * jtx-remote `sr18_writer.restore_image` and `restore`; vectors/restore.json holds the checks and the frames to
 * the Python's. `restoreImage` also checks a captured SEND OUT MIDI backup before it is written back (untested on
 * a unit: V11, claim `restore.user-memory` in src/tested.ts).
 */
import { END, DATA, HEADER, checkImage, command, dumpBlocks, endCount } from "../formats/sr18file";
import { hash16 } from "./hash";
import { wallClock } from "./sector";
import {
  BUF,
  FF_PAGE_AT,
  FILESYS_PTR,
  FILL,
  OP_SF_READ,
  OP_SF_WRITE,
  SF_PAGE,
  STAGE,
  V1,
  WriteError,
  loadWriter,
  op,
  pokeImage,
  ramHash,
  type StubHost,
} from "./stub";

const hx = (n: number) => "0x" + n.toString(16);

/**
 * (blocks, image padded to a 256-byte page) from a restore `.syx`, checked as the unit would (`fsBlocks`: the unit's
 * file system size in 64-byte blocks; the 1 MB user memory's by default).
 */
export function restoreImage(syx: Uint8Array, fsBlocks?: number): { blocks: number; image: Uint8Array } {
  const msgs: Uint8Array[] = [];
  for (let i = 0; i < syx.length; ) {
    const j = syx.indexOf(0xf7, i);
    if (j < 0) throw new WriteError("not an SR-18 restore file (bytes after its last message)");
    msgs.push(syx.subarray(i, j + 1));
    i = j + 1;
  }
  const cmds = msgs.map(command);
  if (!cmds.length || cmds[0] !== HEADER || cmds[cmds.length - 1] !== END || cmds.slice(1, -1).some((c) => c !== DATA)) {
    throw new WriteError("not an SR-18 restore file");
  }
  const blocks = dumpBlocks(msgs);
  if (endCount(msgs[msgs.length - 1] as Uint8Array) !== blocks.length) throw new WriteError("its end message's count is not its packet count");
  const bad = fsBlocks === undefined ? checkImage(blocks) : checkImage(blocks, fsBlocks);
  if (bad.length) throw new WriteError("the unit would free part of it: " + bad.slice(0, 4).join("; "));
  const len = blocks.length * 64;
  const image = new Uint8Array(len + ((SF_PAGE - (len % SF_PAGE)) % SF_PAGE)).fill(0xff);
  blocks.forEach((b, i) => image.set(b, i * 64));
  return { blocks: blocks.length, image };
}

export interface RestoreOptions {
  log?: (line: string) => void;
  clock?: () => number;
  progress?: (done: number, total: number) => Promise<void> | void;
}

const u32 = (b: Uint8Array) => ((b[0] as number) | ((b[1] as number) << 8) | ((b[2] as number) << 16) | ((b[3] as number) << 24)) >>> 0;

/** Write a restore into the serial flash and check it by read-back; the unit mounts it at the next power-on. */
export async function restore(d: StubHost, syx: Uint8Array, opts: RestoreOptions = {}): Promise<void> {
  const log = opts.log ?? (() => {});
  const clock = opts.clock ?? wallClock;
  const { blocks, image: img } = restoreImage(syx);
  const fs = u32(await d.peek(FILESYS_PTR, 4));
  const total = u32(await d.peek(fs + 4, 4)) * 64;
  if ((total !== 0x100000 && total !== 0x20000) || img.length > total) {
    throw new WriteError(`unexpected user memory size ${hx(total)}, or the image is too big`);
  }
  restoreImage(syx, total / 64); // again against this unit's own file system size (a 128 KB unit's)
  await loadWriter(d);
  const t0 = clock();
  const ffPage = new Uint8Array(SF_PAGE).fill(0xff);
  await pokeImage(d, FF_PAGE_AT, ffPage);
  if ((await ramHash(d, FF_PAGE_AT, SF_PAGE)) !== hash16(ffPage)) throw new WriteError("the 0xFF page did not land. Nothing written.");
  log(`${blocks} blocks; writing the user memory ${STAGE / 1024} KB at a time ...`);
  let held: Uint8Array | null = null;
  for (let o = 0; o < img.length; o += STAGE) {
    const piece = img.subarray(o, o + STAGE);
    await pokeImage(d, BUF, piece, held, V1);
    held = piece;
    if ((await ramHash(d, BUF, piece.length)) !== hash16(piece)) throw new WriteError(`the piece at ${hx(o)} did not land in RAM. Run it again.`);
    for (let p = 0; p < piece.length; p += 16 * SF_PAGE) {
      await op(d, OP_SF_WRITE, o + p, BUF + p, Math.min(16 * SF_PAGE, piece.length - p), 60_000);
    }
    await opts.progress?.(o + piece.length, total);
  }
  for (let o = img.length; o < total; o += 256 * SF_PAGE) {
    await op(d, OP_SF_WRITE, o, FF_PAGE_AT, (FILL + Math.min(256 * SF_PAGE, total - o)) >>> 0, 120_000);
  }
  const want = new Uint8Array(total).fill(0xff);
  want.set(img);
  for (let o = 0; o < total; o += STAGE) {
    const n = Math.min(STAGE, total - o);
    await op(d, OP_SF_READ, o, BUF, n, 30_000);
    if ((await ramHash(d, BUF, n)) !== hash16(want.subarray(o, o + n))) throw new WriteError(`read-back differs at ${hx(o)}. Run it again.`);
    await opts.progress?.(o + n, total);
  }
  log(`written and read back (${(clock() - t0).toFixed(0)} s). Power-cycle the unit to load it.`);
}
