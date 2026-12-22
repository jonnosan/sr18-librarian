/**
 * Our RAM stub's ops, as the simulator runs them (jtx-remote `SimSR18._stub`). NOR offsets are relative to the
 * latched bank, as on the unit. M2 has the reads: OP_HASH (the dump's per-sector check) and OP_COPY; M4 adds the
 * writes (OP_ERASE, OP_PROGRAM_BUF, OP_SF_WRITE, OP_SF_READ, OP_CALL) with the parity vectors that cover them.
 * An op not modelled yet throws, so a test or the Demo unit can never pretend a write happened.
 */
import { hash16 } from "../write/hash";
import { OP_COPY, OP_ERASE, OP_HASH, OP_NOP, OP_PROGRAM_BUF, SOUNDROM_LO } from "../write/stub";
import { FLASH_BANK_BYTES } from "../core/monitor";
import type { SimSR18 } from "./sim";

export class SimNotModelled extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SimNotModelled";
  }
}

/** One stub op: its d0, or null when the unit stops answering. `base` is the absolute NOR offset (bank + off). */
export type StubOp = (sim: SimSR18, off: number, src: number, n: number, base: number) => number | null;

export const OPS: Record<number, StubOp> = {
  [OP_NOP]: () => 0,
  [OP_HASH]: (sim, _off, src, n) => hash16(sim.read(src, n - (n % 2))),
  [OP_COPY]: (sim, _off, src, n, base) => {
    sim.writeRam(src, sim.nor.read(base, n));
    return 0;
  },
};

export function runStubOp(sim: SimSR18, code: number, off: number, src: number, n: number): number | null {
  const base = sim.bank * FLASH_BANK_BYTES + off;
  if ((code === OP_ERASE || code === OP_PROGRAM_BUF) && base < SOUNDROM_LO) {
    sim.break(`stub op ${code} at NOR 0x${base.toString(16)}: below the sound ROM`, false);
    return 0;
  }
  const fn = OPS[code];
  if (!fn) throw new SimNotModelled(`stub op ${code} is not in the Demo unit yet (later milestones add it)`);
  return fn(sim, off, src, n, base);
}
