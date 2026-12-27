/**
 * "This unit's sound ROM has been changed": set when this page starts writing a unit's sound ROM (a Drum Set,
 * putting the factory sounds back, a recovery) and when the stock check finds sectors that differ from a known
 * factory set; cleared only by a stock check that finds every sector factory. While it is set, going back to stock
 * 1.02 has no way round the check: a silent unit (Download Ready already, say) gets no tick, and an unknown sound
 * ROM no typed override, since this page knows the sounds were changed and stock 1.02 could not put them back.
 *
 * Kept per unit: a Demo unit by its simulator (in this tab), a real one by the name its ROM backup is kept under,
 * in this browser's storage (shared by its tabs, and with the page as it was before version 2: the same key) and in
 * memory where the browser refuses storage.
 */
import { keep, kept } from "jtx-panel-kit/core/store";
import type { Place } from "./job";

const PREFIX = "sr18-librarian:sounds-changed:";
const sims = new WeakMap<object, string>();
const labels = new Map<string, string>();
type Which = Pick<Place, "sim" | "label">;

/** When this unit's sound ROM was last marked changed (an ISO time), or null. */
export function soundsChangedAt(p: Which): string | null {
  return p.sim ? (sims.get(p.sim) ?? null) : (labels.get(p.label) ?? kept(PREFIX + p.label));
}

/** Mark this unit's sound ROM changed (now), or clear the mark (`on` false: a check found it all factory). */
export function markSoundsChanged(p: Which, on = true): void {
  const at = new Date().toISOString();
  if (p.sim) return void (on ? sims.set(p.sim, at) : sims.delete(p.sim));
  if (on) labels.set(p.label, at);
  else labels.delete(p.label);
  keep(PREFIX + p.label, on ? at : null); // refused: the mark in memory still holds for this tab
}
