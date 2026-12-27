/**
 * The browser's place for backups, for every tab of the page, and for the page as it was before version 2 at the same
 * address: one writer at a time, and the browser asked to keep what is there.
 *
 * `UNIT_LOCK` is the name that page takes around each of its steps, and the kit's Link holds it from this page's
 * connecting to its disconnecting (src/model.ts), so the two never write to one unit, or one backup, at the same time.
 */
import { MemoryStores, type DumpStore, type Stores } from "./dumpstore";
import { OpfsStore, OpfsStores, opfsSupported } from "./opfs";

export const UNIT_LOCK = "sr18-unit";
/** How long to wait for the lock (ms): the old page takes it for each of its reads, tens of milliseconds. */
export const LOCK_GRACE_MS = 500;

/** Run `fn` holding the lock; "busy" when another tab holds it for longer than `waitMs`. */
export async function withFiles<T>(fn: () => Promise<T>, waitMs = LOCK_GRACE_MS): Promise<T | "busy"> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks?.request) return fn();
  const late = new AbortController();
  const t = setTimeout(() => late.abort(), waitMs);
  try {
    return (await locks.request(UNIT_LOCK, { signal: late.signal }, async () => (clearTimeout(t), fn()))) as T;
  } catch (e) {
    if (late.signal.aborted && e instanceof Error && e.name === "AbortError") return "busy";
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/** Close the files a job wrote, so that another tab can have them (the browser's file handles are one tab's alone). */
export async function letGoOf(store: DumpStore): Promise<void> {
  if (store instanceof OpfsStore) await store.release().catch(() => undefined);
}

/** Ask the browser to keep this site's storage (true: granted, false: refused, null: not offered). */
export async function persistStorage(): Promise<boolean | null> {
  const s = (globalThis.navigator as Navigator | undefined)?.storage;
  if (!s?.persist) return null;
  try {
    return (await s.persisted?.()) || (await s.persist());
  } catch {
    return false;
  }
}

/** The browser's own file system, or memory where it has none, or refuses it (a private window). */
export async function openStores(): Promise<Stores> {
  if (!opfsSupported()) return new MemoryStores();
  const s = new OpfsStores();
  return s.labels().then(() => s, () => new MemoryStores());
}

/**
 * A unit name as a folder name in the browser's file system: no path separators or characters a file system
 * refuses, not "." or "..", at most 60 characters.
 */
export function safeLabel(raw: string): string {
  const s = raw.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-").trim().slice(0, 60).trim();
  return !s || s === "." || s === ".." ? "My SR-18" : s;
}
