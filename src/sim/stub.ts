/**
 * Our RAM stubs' ops, as the simulator runs them: v1 (jtx-remote `SimSR18._stub`, NOR offsets relative to the
 * latched bank, as on the unit) and v2 (`SimSR18._stub_v2`: absolute offsets, its own latch left at the app's
 * `shadowBank`, its refusals and error codes). What the v2 sim does is what the stub's source and its
 * instruction-level simulation say, not what a unit was seen to do: v2 is UNTESTED ON A UNIT.
 *
 * - v1: an erase or program below the sound ROM (0x80000) is refused here as a host error (recorded, thrown when
 *   strict), though the v1 stub on the unit would do it. Ops 1, 2 and unknown ones answer 0.
 * - v2: an erase, program or copy below 0x80000, past 32 MB or across a 1 MB bank answers E_RANGE, a misaligned one
 *   E_ALIGN, touching nothing; ops 1 and 2 answer E_OP; `dmaStuck` makes a NOR op answer E_BUSY.
 */
import { hash16 } from "../write/hash";
import {
  BANK,
  BROADCAST,
  CONTINUE,
  CUR_PLAYER,
  E_ALIGN,
  E_BUSY,
  E_OP,
  E_RANGE,
  FILL,
  KEYS,
  KEY_DOWN,
  OP_CALL,
  OP_COPY,
  OP_ERASE,
  OP_HASH,
  OP_NOR_HASH,
  OP_PROGRAM_BUF,
  OP_SF_READ,
  OP_SF_WRITE,
  OP_VERSION,
  REFUSED_KEYS,
  SECTOR,
  SF_PAGE,
  SONG_MGR,
  SOUNDROM_LO,
  START,
  STOP,
  V2_SIG,
} from "../write/stub";
import { SAVE_SETUP } from "../core/monitor";
import type { SimSR18 } from "./sim";

const NOR_BYTES = 0x2000000;

/** Programming NOR only clears bits: the NOR at `off` becomes NOR & data. */
function program(sim: SimSR18, off: number, data: Uint8Array): void {
  const n = Math.max(0, Math.min(data.length, NOR_BYTES - off));
  const cur = sim.nor.read(off, n);
  for (let i = 0; i < n; i++) cur[i] = (cur[i] as number) & (data[i] as number);
  sim.nor.write(off, cur);
}

function sfWrite(sim: SimSR18, off: number, data: Uint8Array): void {
  sim.sf.set(data.subarray(0, Math.max(0, sim.sf.length - off)), off);
}

/** One FLASHWRITE (v1) op: its d0, or null when the unit stops answering. */
export function runStubOp(sim: SimSR18, code: number, off: number, src: number, n: number): number | null {
  const base = sim.bank * BANK + off;
  if ((code === OP_ERASE || code === OP_PROGRAM_BUF) && base < SOUNDROM_LO) {
    sim.break(`stub op ${code} at NOR 0x${base.toString(16)}: below the sound ROM`, false);
    return 0;
  }
  switch (code) {
    case OP_ERASE: {
      const s = Math.floor(base / SECTOR) * SECTOR;
      sim.nor.write(s, new Uint8Array(SECTOR).fill(0xff));
      return 0;
    }
    case OP_PROGRAM_BUF:
      program(sim, base, sim.read(src, n));
      return 0;
    case OP_COPY:
      sim.writeRam(src, sim.nor.read(base, Math.max(0, Math.min(n, NOR_BYTES - base))));
      return 0;
    case OP_HASH:
      return hash16(sim.read(src, n - (n % 2)));
    case OP_SF_WRITE:
      if (n >= FILL) {
        const m = n - FILL;
        const page = sim.read(src, SF_PAGE);
        const fill = new Uint8Array(Math.floor(m / SF_PAGE) * SF_PAGE);
        for (let o = 0; o < fill.length; o += SF_PAGE) fill.set(page, o);
        sfWrite(sim, off, fill);
      } else sfWrite(sim, off, sim.read(src, n));
      return 0;
    case OP_SF_READ:
      sim.writeRam(src, sim.sf.slice(off, off + n));
      return 0;
    case OP_CALL:
      return firmwareCall(sim, off, src, n);
    default:
      return 0;
  }
}

/** A firmware function run through stub op 8: the panel's routines the writer uses. */
function firmwareCall(sim: SimSR18, fn: number, a: number, b: number): number | null {
  sim.fnCalls.push([fn, a, b]);
  if (fn === BROADCAST && a === KEY_DOWN) {
    if (REFUSED_KEYS.has(b)) {
      sim.break(`key code ${b} posted: the unit freezes`, true);
      return null;
    }
    if (b === KEYS.SONG) sim.writeRam(CUR_PLAYER, sim.read(SONG_MGR, 4));
    else if (b === KEYS.PLAY) sim.setRunning(!sim.running()); // PLAY (PAUSE): play, pause
    else if (b === KEYS.STOP) sim.setRunning(false);
  } else if (fn === START || fn === CONTINUE) {
    sim.setRunning(true);
  } else if (fn === STOP) {
    sim.setRunning(false);
  } else if (fn === SAVE_SETUP) {
    sim.callOp(SAVE_SETUP);
  }
  return 0;
}

/** One FLASHWRITE_V2 op, as its source runs it: absolute offsets, its own latch, refusals before anything is touched. */
export function runStubV2Op(sim: SimSR18, code: number, off: number, src: number, n: number): number | null {
  if (code === OP_VERSION) return V2_SIG;
  if (code === 1 || code === 2) return E_OP;
  if (code !== OP_ERASE && code !== OP_PROGRAM_BUF && code !== OP_COPY && code !== OP_NOR_HASH) {
    return code === OP_HASH || code === OP_SF_WRITE || code === OP_SF_READ || code === OP_CALL
      ? runStubOp(sim, code, off, src, n)
      : 0;
  }
  if (code === OP_ERASE) n = SECTOR;
  if (
    (code === OP_ERASE && off % SECTOR) ||
    (code === OP_PROGRAM_BUF && ((off | n) >>> 0) % 32) ||
    ((code === OP_COPY || code === OP_NOR_HASH) && n % 2)
  ) {
    return E_ALIGN;
  }
  const floor = code === OP_NOR_HASH ? 0 : SOUNDROM_LO;
  if (off < floor || off + n > NOR_BYTES || (off % BANK) + n > BANK) return E_RANGE;
  if (sim.dmaStuck) return E_BUSY;
  sim.bank = Math.floor(off / BANK); // latched by the stub, interrupts masked: no note moves it
  try {
    if (code === OP_ERASE) sim.nor.write(off, new Uint8Array(SECTOR).fill(0xff));
    else if (code === OP_PROGRAM_BUF) program(sim, off, sim.read(src, n));
    else if (code === OP_COPY) sim.writeRam(src, sim.nor.read(off, n));
    else return hash16(sim.nor.read(off, n));
    return 0;
  } finally {
    sim.bank = sim.shadowBank;
  }
}
