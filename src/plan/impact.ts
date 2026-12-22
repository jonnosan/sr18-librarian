/**
 * What a bank plan changes in the factory set, for the page's impact view (mockup 4b): per pad, the factory slot it
 * overwrites, its size and the factory sounds that play it now; every sound and factory kit that changes; the
 * sectors and the time to write them. The lists are the plan's own (`hosts`, `damaged`, `changed_kits`, as
 * jtx-remote's bank builder decides them); this only puts them together with `sampleUsers` for the page.
 */
import { changedSounds, minutes, type BankPlan } from "./bank";

export interface PadImpact {
  pad: number;
  file: string;
  bytes: number;
  slot: string;
  slotBytes: number;
  /** The factory sounds that play this slot now (they play the new sample after the write). */
  usedBy: string[];
  host: string;
}

export interface Impact {
  pads: PadImpact[];
  bytes: number;
  sectors: number;
  minutes: [number, number];
  sounds: string[];
  hosts: string[];
  damaged: string[];
  kits: string[];
}

/** `users`: sample id -> the sound names that use it (`sampleUsers` of the ROM). Largest sample first, as 4b shows. */
export function impact(plan: BankPlan, users: Map<string, string[]>): Impact {
  const pads = plan.pads
    .map((p) => ({ pad: p.pad, file: p.file, bytes: p.bytes, slot: p.slot, slotBytes: p.slot_bytes, usedBy: users.get(p.slot) ?? [], host: p.host }))
    .sort((a, b) => b.bytes - a.bytes || a.pad - b.pad);
  return {
    pads,
    bytes: plan.pads.reduce((a, p) => a + p.bytes, 0),
    sectors: plan.sectors.length,
    minutes: minutes(plan),
    sounds: changedSounds(plan),
    hosts: plan.hosts,
    damaged: plan.damaged,
    kits: plan.changed_kits,
  };
}
