/**
 * The owner's patterns, songs and Drum Sets (the unit's user memory): kept from a SEND OUT MIDI that the unit sends from
 * its own panel, and written back. The page sends nothing while it listens; it keeps the unit to itself, since any
 * reading would share the unit's MIDI OUT with the dump. (Restoring is untested on a unit: claim
 * `restore.user-memory`.)
 */
import { type CapturedDump, DumpCatcher, dumpSyx } from "../core/capture";
import { BASS, KIT, PATTERN, SETUP, SONG, captureFiles, parseKey } from "../formats/sr18file";
import { letGoOf, persistStorage } from "../rom/files";
import { restore, restoreImage } from "../write/restore";
import { WriteError } from "../write/stub";
import { type Unit, errorText } from "../unit";
import { type Place, breathe, notReady, plainEnd, storeOf } from "./job";

export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
/** The file name a captured dump is downloaded (and kept in this browser) under. */
export const captureName = (d: CapturedDump): string => `sr18-user-memory-${stamp(d.at)}.syx`;
/** The dumps kept beside the ROM backup, newest first. */
export async function savedDumps(p: Pick<Place, "stores" | "label">): Promise<string[]> {
  const store = p.stores.open(p.label);
  const names = (await store.exists()) ? await store.list() : [];
  return names.filter((n) => /^sr18-user-memory-.*\.syx$/.test(n)).sort().reverse();
}

/** Listen until a whole dump has come, or `stop` says so (null). Rejects with `Refused` while anything else has the unit. */
export function capture(unit: Unit, stop: AbortSignal, progress: (packets: number) => void = () => undefined): Promise<CapturedDump | null> {
  return unit.listenJob("the page is listening for the unit's SEND OUT MIDI", (port) =>
    new Promise((ok, no) => {
      if (stop.aborted) return ok(null);
      const line = unit.session.line();
      const end = (d: CapturedDump | null) => (off(), quit(), stop.removeEventListener("abort", stopped), line.broken && !d ? no(new Error("The MIDI connection was broken, so the dump isn't whole. Start again.")) : ok(d));
      const stopped = () => end(null);
      const catcher = new DumpCatcher(end, progress);
      const off = port.listen((m) => catcher.feed(m));
      const quit = unit.session.subscribe(() => line.broken && end(null));
      stop.addEventListener("abort", stopped);
    }),
  );
}
/** Keep a whole dump in this browser. Returns whether it outlasts the tab. */
export async function keepDump(p: Pick<Place, "stores" | "label">, d: CapturedDump): Promise<boolean> {
  if (!d.complete) return false;
  const store = p.stores.open(p.label);
  try {
    await store.put(captureName(d), dumpSyx(d));
    await persistStorage();
    return p.stores.kind === "opfs";
  } catch {
    return false;
  } finally {
    await letGoOf(store);
  }
}

export interface UserBackup {
  name: string;
  syx: Uint8Array;
  blocks: number;
  /** what is in it, in words */
  summary: string;
}
function contents(syx: Uint8Array): string {
  const files = [...captureFiles(syx).keys()].map(parseKey);
  const n = (t: number) => files.filter(([type]) => type === t).length;
  const parts = ([[n(PATTERN), "pattern"], [n(SONG), "song"], [n(KIT), "Drum Set"], [n(BASS), "bass program"]] as const)
    .filter(([k]) => k)
    .map(([k, w]) => `${k} ${w}${k === 1 ? "" : "s"}`);
  if (n(SETUP)) parts.push("the Setup");
  return parts.length ? `contains ${parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0]}` : "contains nothing";
}
/** Refuses anything that is not a restore the unit would take whole. */
export function checkUserBackup(name: string, syx: Uint8Array): UserBackup | { refused: string; detail?: string } {
  try {
    const { blocks } = restoreImage(syx);
    return { name, syx, blocks, summary: contents(syx) };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return {
      refused: `${name} isn't a saved copy of an SR-18's patterns & songs (a SEND OUT MIDI .syx), so nothing is written from it.`,
      detail: e instanceof WriteError ? why : `not an SR-18 user-memory backup (${why})`,
    };
  }
}

export type UserEnd = { end: "done" } | { end: "refused" | "failed"; why: string };
/** Write a checked backup into the unit's user memory, all of it, and read it back. Heard after the next power-on. */
export async function restoreUser(p: Place, b: UserBackup, progress: (done: number, total: number) => void): Promise<UserEnd> {
  let begun = false;
  try {
    return await p.unit.job("your patterns and songs are being written", async (d) => {
      void persistStorage();
      const why = await notReady(d);
      if (why) return { end: "refused", why: `Nothing written: ${why}` };
      begun = true;
      await restore(d, b.syx, {
        progress: async (done, total) => {
          progress(done, total);
          await breathe();
        },
      });
      return { end: "done" };
    });
  } catch (e) {
    if (!begun) return { end: "refused", why: plainEnd(e) ?? errorText(e) };
    return { end: "failed", why: `${errorText(e)} Run it again: the whole user memory is rewritten each time.` };
  }
}
/** Where a kept dump lies, as bytes. */
export const readDump = (p: Place, name: string): Promise<Uint8Array> => storeOf(p).read(name);
