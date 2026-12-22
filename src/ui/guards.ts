/**
 * What a long job at the unit takes from the browser: a screen Wake Lock (taken again when the tab comes back to
 * the front, since the browser drops it when the tab is hidden), a Web Lock so only one tab drives the unit,
 * persistent storage (so the browser does not evict a half-made backup), and a warning before the tab is closed.
 * Each is skipped where the browser lacks it.
 */

export const UNIT_LOCK = "sr18-unit";

/** Run `fn` holding the unit's Web Lock; "busy" when another tab holds it. */
export async function withUnitLock<T>(fn: () => Promise<T>): Promise<T | "busy"> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks?.request) return fn();
  return locks.request(UNIT_LOCK, { ifAvailable: true }, async (lock) => (lock ? fn() : "busy")) as Promise<T | "busy">;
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

/** Let the page paint (a Demo unit answers at once, so a dump would otherwise hold the main thread). */
export function yieldToPage(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}
