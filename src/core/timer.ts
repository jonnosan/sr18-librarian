/**
 * Timers that keep time in a hidden tab. Chrome throttles a hidden page's own timers (about one wake-up a second,
 * and after five minutes hidden as few as one a minute), which stretched a paced firmware stream to a crawl. A
 * dedicated worker's timers are not throttled that way, and its message back is not a timer task on the page, so
 * `later` runs its timers in a small worker (timer-worker.ts) where the browser has workers, and falls back to the
 * page's own `setTimeout` where it has none or the worker fails to start (a timer already waiting is moved over).
 *
 * `yieldNow` lets other tasks run: `setTimeout(0)` while the tab is visible (the page paints in between), a
 * MessageChannel task while it is hidden (a hidden tab's `setTimeout(0)` waits up to a second, or a minute).
 */

export interface TimerWorker {
  postMessage(msg: { id: number; ms?: number }): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: { preventDefault?(): void; message?: string }) => void) | null;
  terminate?(): void;
}

function defaultWorker(): TimerWorker | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./timer-worker.ts", import.meta.url), { type: "module" }) as unknown as TimerWorker;
  } catch {
    return null; // a page whose CSP refuses workers: the page's own timers still work
  }
}

interface Pending {
  fn: () => void;
  due: number;
}

class WorkerClock {
  private worker: TimerWorker | null | undefined; // undefined: not tried yet; null: none (use setTimeout)
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  /** Timers moved to the page's own setTimeout after the worker failed. */
  private readonly fallback = new Map<number, ReturnType<typeof setTimeout>>();

  constructor(private readonly make: () => TimerWorker | null) {}

  /** Is the worker in use (false before the first timer, and after a failure)? */
  get usingWorker(): boolean {
    return !!this.worker;
  }

  later(fn: () => void, ms: number): () => void {
    const w = this.ensure();
    const id = this.next++;
    ms = Math.max(0, ms);
    if (!w) {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    }
    this.pending.set(id, { fn, due: performance.now() + ms });
    w.postMessage({ id, ms });
    return () => {
      if (this.pending.delete(id)) this.worker?.postMessage({ id });
      const t = this.fallback.get(id);
      if (t !== undefined) {
        clearTimeout(t);
        this.fallback.delete(id);
      }
    };
  }

  private ensure(): TimerWorker | null {
    if (this.worker !== undefined) return this.worker;
    let w: TimerWorker | null = null;
    try {
      w = this.make();
    } catch {
      w = null;
    }
    this.worker = w;
    if (!w) return null;
    w.onmessage = (ev) => {
      const id = ev.data as number;
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      p.fn();
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      this.failOver();
    };
    return w;
  }

  /** Drop the worker and every waiting timer (tests start over with `resetTimers`). */
  dispose(): void {
    try {
      this.worker?.terminate?.();
    } catch {
      /* gone already */
    }
    this.worker = undefined;
    this.pending.clear();
    for (const t of this.fallback.values()) clearTimeout(t);
    this.fallback.clear();
  }

  /** The worker could not start or died: every waiting timer goes to setTimeout, with the time it has left. */
  private failOver(): void {
    const w = this.worker;
    this.worker = null;
    try {
      w?.terminate?.();
    } catch {
      /* gone already */
    }
    const now = performance.now();
    for (const [id, p] of this.pending) {
      this.fallback.set(
        id,
        setTimeout(() => {
          this.fallback.delete(id);
          p.fn();
        }, Math.max(0, p.due - now)),
      );
    }
    this.pending.clear();
  }
}

let clock = new WorkerClock(defaultWorker);

/** Run `fn` after `ms` (from the timer worker where there is one); returns a cancel. */
export function later(fn: () => void, ms: number): () => void {
  return clock.later(fn, ms);
}

/** Is `later` running on the worker right now (for the page's notes and the tests)? */
export function timersInWorker(): boolean {
  return clock.usingWorker;
}

/** Tests: start over with a worker from `make` (null: none), or with the browser's own when `make` is omitted. */
export function resetTimers(make: () => TimerWorker | null = defaultWorker): void {
  clock.dispose();
  clock = new WorkerClock(make);
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Let other tasks run (see the top of this file). */
export function yieldNow(): Promise<void> {
  if (hidden() && typeof MessageChannel !== "undefined") {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}
