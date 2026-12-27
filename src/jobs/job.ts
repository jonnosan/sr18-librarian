/** What every long job at the unit has in common. */
import { NoAnswer, Refused } from "jtx-panel-kit/core/session";
import { yieldNow } from "jtx-panel-kit/core/timer";
import type { SR18 } from "../core/monitor";
import { buildOf } from "../core/builds";
import type { DumpStore, Stores } from "../rom/dumpstore";
import { PLAYING } from "../write/panel";
import { running } from "../write/stub";
import type { Unit } from "../unit";

/** The unit a job is for, and where its backup is kept. */
export interface Place {
  unit: Unit;
  /** one of the page's own Demo units */
  demo: boolean;
  /** which one (romMarks: a mark of the page's memory belongs to it) */
  sim?: object | undefined;
  stores: Stores;
  label: string;
}
export const storeOf = (p: Place): DumpStore => p.stores.open(p.label);

/** Nothing was written, and why: the page's own word, not a fault. */
export class NotDone extends Error {}

/** Let the page paint, also in a hidden tab (a Demo unit answers at once, so a job would hold the page otherwise). */
export const breathe = yieldNow;

/** The unit still answers as V2.07, and is stopped: null, or why a job can't begin. Asked again at the start of each. */
export async function notReady(d: SR18): Promise<string | null> {
  const ping = await d.pingState();
  if (ping.state !== "ok" || !buildOf(ping)) return "The unit does not answer as V2.07: it needs V2.07 (Firmware) and the cables both ways.";
  if (await running(d)) return `${PLAYING}, then try again.`;
  return null;
}

/** An outcome for what the page itself refused, or a connection that ended; null: something else went wrong. */
export function plainEnd(e: unknown): string | null {
  if (e instanceof Refused) return `Not started: ${e.why}.`;
  if (e instanceof NotDone) return e.message;
  if (e instanceof NoAnswer) return "The connection to the unit ended.";
  return null;
}

export function duration(s: number): string {
  if (!Number.isFinite(s)) return "…";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${m} m`;
  if (m) return `${m} m ${Math.floor(s % 60)} s`;
  return `${Math.max(0, Math.round(s))} s`;
}
