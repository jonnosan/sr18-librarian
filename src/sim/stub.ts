/**
 * Our RAM stub's ops, as the simulator runs them (jtx-remote `SimSR18._stub`). Milestone M1 has only the no-op;
 * each later milestone adds its ops to `OPS` with the parity vectors that cover them:
 * M2 OP_COPY and OP_HASH (dump checks), M4 OP_ERASE, OP_PROGRAM_BUF, OP_SF_WRITE, OP_SF_READ and OP_CALL.
 * An op not modelled yet throws, so a test or the Demo unit can never pretend a write happened.
 */
import { OP_NOP } from "../write/stub";
import type { SimSR18 } from "./sim";

export class SimNotModelled extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SimNotModelled";
  }
}

/** One stub op: its d0, or null when the unit stops answering. NOR offsets are relative to the latched bank. */
export type StubOp = (sim: SimSR18, off: number, src: number, n: number) => number | null;

export const OPS: Record<number, StubOp> = {
  [OP_NOP]: () => 0,
};

export function runStubOp(sim: SimSR18, code: number, off: number, src: number, n: number): number | null {
  const fn = OPS[code];
  if (!fn) throw new SimNotModelled(`stub op ${code} is not in the Demo unit yet (later milestones add it)`);
  return fn(sim, off, src, n);
}
