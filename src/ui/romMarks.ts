/**
 * "This unit's sound ROM has been changed": set when this page starts writing a unit's sound ROM (a Drum Set,
 * putting the factory sounds back, a recovery) and when the stock check finds sectors that differ from a known
 * factory set; cleared only by a stock check that finds every sector factory. While it is set, going back to stock
 * 1.02 has no way round the check: a silent unit (Download Ready already, say) gets no tick, and an unknown sound
 * ROM no typed override, since this page knows the sounds were changed and stock 1.02 could not put them back.
 *
 * Kept per unit: a Demo unit by its simulator (in this tab), a real one by the name its ROM backup is kept under,
 * in this browser's storage (shared by its tabs) and in memory where the browser refuses storage.
 */
import type { Connection } from "./connection";

const PREFIX = "sr18-librarian:sounds-changed:";
const sims = new WeakMap<object, string>();
const labels = new Map<string, string>();

/** When this unit's sound ROM was last marked changed (an ISO time), or null. */
export function soundsChangedAt(conn: Connection, label: string): string | null {
  if (conn.sim) return sims.get(conn.sim) ?? null;
  const mem = labels.get(label);
  if (mem) return mem;
  try {
    return globalThis.localStorage?.getItem(PREFIX + label) ?? null;
  } catch {
    return null;
  }
}

/** Mark this unit's sound ROM changed (now), or clear the mark (`on` false: a check found it all factory). */
export function markSoundsChanged(conn: Connection, label: string, on = true): void {
  const at = new Date().toISOString();
  if (conn.sim) {
    if (on) sims.set(conn.sim, at);
    else sims.delete(conn.sim);
    return;
  }
  if (on) labels.set(label, at);
  else labels.delete(label);
  try {
    if (on) globalThis.localStorage?.setItem(PREFIX + label, at);
    else globalThis.localStorage?.removeItem(PREFIX + label);
  } catch {
    /* the in-memory mark still holds for this tab */
  }
}
