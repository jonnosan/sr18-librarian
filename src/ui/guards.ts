/**
 * What a long job at the unit takes from the browser: a screen Wake Lock (taken again when the tab comes back to
 * the front, since the browser drops it when the tab is hidden), a Web Lock so only one tab drives the unit,
 * persistent storage (so the browser does not evict a half-made backup), and a warning before the tab is closed.
 * Each is skipped where the browser lacks it.
 */

import { yieldNow } from "../core/timer";

export const UNIT_LOCK = "sr18-unit";

/**
 * How long a job waits for the unit's Web Lock before it says the unit is busy. The Remote panel holds the lock for
 * each of its reads (two peeks, tens of milliseconds), so a job started meanwhile waits that out instead of being
 * refused; a backup or a write in another tab holds it for minutes and still refuses it.
 */
export const LOCK_GRACE_MS = 500;

/**
 * Run `fn` holding the unit's Web Lock; "busy" when another tab (or another step of this one) holds it for longer
 * than `waitMs` (0: not at all, as the Remote panel's reads do).
 */
export async function withUnitLock<T>(fn: () => Promise<T>, waitMs: number = LOCK_GRACE_MS): Promise<T | "busy"> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks?.request) return fn();
  const NOT_NOW = Symbol("not now");
  const first = await (locks.request(UNIT_LOCK, { ifAvailable: true }, async (lock) => (lock ? fn() : NOT_NOW)) as Promise<T | typeof NOT_NOW>);
  if (first !== NOT_NOW) return first;
  if (waitMs <= 0) return "busy";
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), waitMs);
  try {
    return (await locks.request(UNIT_LOCK, { signal: ac.signal }, async () => {
      clearTimeout(t);
      return fn();
    })) as T;
  } catch (e) {
    if (ac.signal.aborted && e instanceof Error && e.name === "AbortError") return "busy";
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/**
 * The unit's Web Lock held across user steps (Download Ready, the stream, the power cycle, the check): `take()`
 * resolves true once held (or where the browser has no Web Locks), false when another tab holds it; `release()`
 * lets it go. A view releases it when its flow ends or the view goes away.
 */
export class UnitLock {
  private free: (() => void) | null = null;

  get held(): boolean {
    return this.free !== null;
  }

  async take(): Promise<boolean> {
    if (this.free) return true;
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    if (!locks?.request) {
      this.free = () => undefined;
      return true;
    }
    const hold = (opts: LockOptions) =>
      new Promise<boolean>((resolve, reject) => {
        locks
          .request(UNIT_LOCK, opts, async (lock) => {
            if (!lock) return resolve(false);
            await new Promise<void>((release) => {
              this.free = release;
              resolve(true);
            });
          })
          .catch(reject);
      });
    if (await hold({ ifAvailable: true })) return true;
    // Held: most likely by one of the Remote panel's reads, which lets go in milliseconds (LOCK_GRACE_MS).
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), LOCK_GRACE_MS);
    try {
      return await hold({ signal: ac.signal });
    } catch (e) {
      if (ac.signal.aborted) return false;
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  release(): void {
    const f = this.free;
    this.free = null;
    f?.();
  }
}

export class KeepAwake {
  private sentinel: WakeLockSentinel | null = null;
  private active = false;
  private readonly onVisible = () => {
    if (this.active && document.visibilityState === "visible") void this.take();
  };

  async start(): Promise<void> {
    this.active = true;
    document.addEventListener("visibilitychange", this.onVisible);
    await this.take();
  }

  stop(): void {
    this.active = false;
    document.removeEventListener("visibilitychange", this.onVisible);
    void this.sentinel?.release().catch(() => undefined);
    this.sentinel = null;
  }

  /** Is the screen being kept awake right now? */
  get held(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  private async take(): Promise<void> {
    const wl = (navigator as Navigator & { wakeLock?: WakeLock }).wakeLock;
    if (!wl) return;
    try {
      this.sentinel = await wl.request("screen");
    } catch {
      this.sentinel = null; // refused (hidden tab, battery saver): the job goes on, the screen may sleep
    }
  }
}

function onBeforeUnload(e: BeforeUnloadEvent): void {
  e.preventDefault();
  e.returnValue = "";
}

/** While `on`, closing or reloading the tab asks first. */
export function warnOnLeave(on: boolean): void {
  if (on) window.addEventListener("beforeunload", onBeforeUnload);
  else window.removeEventListener("beforeunload", onBeforeUnload);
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

/**
 * Let the page paint (a Demo unit answers at once, so a dump would otherwise hold the main thread). In a hidden tab
 * it yields without a timer (timer.ts `yieldNow`): a hidden tab's `setTimeout(0)` can wait a second or a minute,
 * and an install or restore yields after every piece.
 */
export function yieldToPage(): Promise<void> {
  return yieldNow();
}
