/**
 * Going back to stock 1.02, its first step: is the sound ROM factory? Stock 1.02 has no monitor, so after it the sound
 * ROM can't be checked or rewritten over MIDI: a Drum Set's samples would stay there (until the unit runs V2.07
 * again). So before the send is offered, the unit (answering as V2.07) hashes each of its 252 sound-ROM sectors, and
 * the page compares them with the factory hashes it carries (`checkFactory` against SOUNDROM_V106D: one unit's
 * SOUNDROM V1.06d dump; other versions untested: claim `soundrom.other-versions`). No ROM backup is needed for that.
 *
 * Outcomes: all match (the send is enabled); some differ (put back through Restore first, then check again: the send
 * stays locked, with no override); an unknown sound ROM (most differ: compare with this unit's own backup if the browser
 * has it, else a typed override); the unit silent (already stock, the cables, or Download Ready already: a tick to
 * send anyway). A unit this page has written or found changed (marks.ts) gets neither the override nor the tick until a
 * check finds it all factory. The page keeps the unit from the check until the send (`StockGate.hold`), so nothing else can
 * write it in between.
 */
import { NoAnswer } from "jtx-panel-kit/core/session";
import { demoRom } from "../demo";
import { DumpReader } from "../rom/dumpstore";
import { SOUNDROM_V106D, type FactorySet, tableFromDump, tableFromImage } from "../rom/factory";
import { letGoOf } from "../rom/files";
import { safetyCopy, safetyText } from "../rom/sums";
import { type FactoryReport, checkFactory } from "../write/install";
import { PLAYING } from "../write/panel";
import { DEFAULT_STUB, NOR_END, SECTOR, SOUNDROM_LO, running } from "../write/stub";
import { buildOf } from "../core/builds";
import { errorText } from "../unit";
import { DEMO_BACKUP_REFUSED, isDemoBackup } from "./builds";
import { NotDone, type Place, breathe, plainEnd, storeOf } from "./job";
import { markSoundsChanged, soundsChangedAt } from "./marks";

export const SECTORS = (NOR_END - SOUNDROM_LO) / SECTOR;
/** What has to be typed to send stock over a sound ROM the page can't vouch for. */
export const OVERRIDE_WORD = "STOCK";
const PINGS = 3;

let demoSet: FactorySet | null = null;
/** The Demo unit's factory set: its made-up ROM's sector hashes (no Alesis bytes). */
export const demoFactorySet = (): FactorySet => (demoSet ??= tableFromImage(demoRom(), "the Demo unit's factory set"));

export type StockResult =
  | { is: "none" }
  | { is: "checked"; rep: FactoryReport; set: string; own: boolean }
  | { is: "silent"; error: boolean }
  | { is: "failed"; why: string };

/** `own`: compared with this unit's backup in this browser. `builtIn`: a Demo unit compared with SOUNDROM V1.06d, which it isn't. */
export async function checkStock(p: Place, o: { own?: boolean; builtIn?: boolean; progress(k: number, n: number, against: string): void }): Promise<StockResult> {
  const store = storeOf(p), own = o.own ?? false;
  // The question goes out before the job: a unit that is silent is an outcome here, and no fault.
  for (let i = 0; ; i++) {
    const a = await p.unit.ask().catch((e: unknown) => e);
    if (a instanceof Error) return { is: "failed", why: plainEnd(a) ?? errorText(a) };
    if (p.unit.session.status.phase === "unplugged" || p.unit.session.status.phase === "closed") return { is: "failed", why: errorText(new NoAnswer()) };
    if (a) break;
    if (i === PINGS - 1) return { is: "silent", error: false };
  }
  const answer = p.unit.session.answer;
  if (answer?.state === "error") return { is: "silent", error: true };
  // An answer this page doesn't know (another build) gets nothing more: its memory map is not known
  if (answer && !buildOf(answer))
    return { is: "failed", why: `The unit answers as an unknown build (monitor ${answer.ver},${answer.sig}), not V2.07: the page sends it nothing more, so it can't check the sound ROM or send stock 1.02 to it.` };
  try {
    return await p.unit.job("the sound ROM is being checked", async (d): Promise<StockResult> => {
      let set: FactorySet;
      if (own) {
        const gate = await safetyCopy(store);
        if (!gate.ok) throw new NotDone(`No complete backup to compare with: ${safetyText(gate)}`);
        const reader = await DumpReader.open(store);
        if (!p.demo && (await isDemoBackup(reader.read))) throw new NotDone(DEMO_BACKUP_REFUSED);
        set = await tableFromDump(reader.read, "this unit's own backup in this browser");
      } else set = p.demo && !o.builtIn ? demoFactorySet() : SOUNDROM_V106D;
      let ping = await d.pingState();
      for (let i = 1; i < PINGS && ping.state !== "ok"; i++) ping = await d.pingState();
      if (ping.state !== "ok") return { is: "silent", error: ping.state === "error" };
      // The hashes are of whatever bank is latched: a playing unit re-latches it under them (as for a backup).
      if (await running(d)) throw new NotDone(`${PLAYING}, then check again.`);
      o.progress(0, SECTORS, set.name);
      const rep = await checkFactory(d, set, {
        stub: DEFAULT_STUB,
        progress: async (k, n) => {
          if (k % 4 === 0 || k === n) o.progress(k, n, set.name);
          await breathe();
        },
      });
      if (await running(d)) throw new NotDone(`${PLAYING}, then check again.`);
      // Edits to a known set mark the unit; a check that finds it all factory is the only thing that clears it.
      if (rep.matches) markSoundsChanged(p, false);
      else if (!rep.unknown) markSoundsChanged(p, true);
      return { is: "checked", rep, set: set.name, own };
    });
  } catch (e) {
    return { is: "failed", why: plainEnd(e) ?? errorText(e) };
  } finally {
    await letGoOf(store);
  }
}

/** Whether the owner may get past a check that didn't pass (typing the word, or a tick for a silent unit). `backupOk`: a complete backup of
 *  this unit is in the browser, which it can be compared with instead. */
export function mayOverride(p: Place, r: StockResult, backupOk: boolean): boolean {
  if (soundsChangedAt(p)) return false;
  return (r.is === "checked" && r.rep.unknown && (r.own || !backupOk)) || r.is === "silent";
}
/** Whether stock 1.02 may be sent, and how it was let through; null: not. `said`: what the owner typed (an unknown sound ROM), or "yes" for the
 *  silent unit's tick. */
export function stockGate(p: Place, r: StockResult, backupOk: boolean, said: string): "factory" | "override" | "silent" | null {
  if (r.is === "checked" && r.rep.matches) return "factory";
  if (!mayOverride(p, r, backupOk)) return null;
  if (r.is === "silent") return said === "yes" ? "silent" : null;
  return said.trim().toUpperCase() === OVERRIDE_WORD ? "override" : null;
}
