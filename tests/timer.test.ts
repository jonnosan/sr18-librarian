import { afterEach, describe, expect, it, vi } from "vitest";
import { QueuePort, lagMeter, pacedSend, sleep } from "../src/core/port";
import { later, resetTimers, timersInWorker, yieldNow, type TimerWorker } from "../src/core/timer";

/** A stand-in for the timer worker: it keeps what it was asked and fires a timer only when the test says so. */
class FakeWorker implements TimerWorker {
  onmessage: TimerWorker["onmessage"] = null;
  onerror: TimerWorker["onerror"] = null;
  posted: { id: number; ms?: number }[] = [];
  live = new Map<number, number>();
  terminated = false;

  postMessage(msg: { id: number; ms?: number }): void {
    this.posted.push(msg);
    if (msg.ms === undefined) this.live.delete(msg.id);
    else this.live.set(msg.id, msg.ms);
  }

  /** Fire timer `id` (as the worker posting it back would). */
  fire(id: number): void {
    this.live.delete(id);
    this.onmessage?.({ data: id });
  }

  /** Fire every live timer, oldest first. */
  fireAll(): void {
    for (const id of [...this.live.keys()]) this.fire(id);
  }

  terminate(): void {
    this.terminated = true;
  }
}

afterEach(() => {
  vi.useRealTimers();
  resetTimers();
});

describe("later (the timer worker)", () => {
  it("runs a timer on the worker, not on the page's setTimeout", () => {
    vi.useFakeTimers();
    const w = new FakeWorker();
    resetTimers(() => w);
    const fn = vi.fn();
    later(fn, 250);
    expect(timersInWorker()).toBe(true);
    expect(w.posted).toEqual([{ id: 1, ms: 250 }]);
    vi.advanceTimersByTime(10_000); // the page's own timers would have fired by now
    expect(fn).not.toHaveBeenCalled();
    w.fire(1);
    expect(fn).toHaveBeenCalledOnce();
    w.fire(1); // a stray repeat is ignored
    expect(fn).toHaveBeenCalledOnce();
  });

  it("a cancel tells the worker, and a message that crosses it is ignored", () => {
    const w = new FakeWorker();
    resetTimers(() => w);
    const fn = vi.fn();
    const cancel = later(fn, 100);
    cancel();
    expect(w.posted).toEqual([{ id: 1, ms: 100 }, { id: 1 }]);
    w.onmessage?.({ data: 1 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("clamps a negative wait to 0", () => {
    const w = new FakeWorker();
    resetTimers(() => w);
    later(() => undefined, -5);
    expect(w.posted[0]).toEqual({ id: 1, ms: 0 });
  });

  it("starting over terminates the old worker, and its late messages run nothing", () => {
    const w = new FakeWorker();
    resetTimers(() => w);
    const fn = vi.fn();
    later(fn, 10);
    resetTimers(() => new FakeWorker());
    expect(w.terminated).toBe(true);
    w.onmessage?.({ data: 1 });
    expect(fn).not.toHaveBeenCalled();
  });

  it("makes one worker for all timers", () => {
    const make = vi.fn(() => new FakeWorker());
    resetTimers(make);
    later(() => undefined, 1);
    later(() => undefined, 2);
    expect(make).toHaveBeenCalledOnce();
  });

  it("without a worker, uses setTimeout", () => {
    vi.useFakeTimers();
    resetTimers(() => null);
    const fn = vi.fn();
    const cancel = later(fn, 100);
    expect(timersInWorker()).toBe(false);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledOnce();
    const fn2 = vi.fn();
    later(fn2, 100)();
    vi.advanceTimersByTime(200);
    expect(fn2).not.toHaveBeenCalled();
    cancel();
  });

  it("a worker that cannot be made (a CSP refusal) falls back to setTimeout", () => {
    vi.useFakeTimers();
    resetTimers(() => {
      throw new Error("refused by CSP");
    });
    const fn = vi.fn();
    later(fn, 50);
    vi.advanceTimersByTime(50);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("a worker that fails moves its waiting timers to setTimeout with the time they have left", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const w = new FakeWorker();
    resetTimers(() => w);
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    later(a, 100);
    const cancelB = later(b, 300);
    later(c, 500);
    vi.advanceTimersByTime(200);
    const prevent = vi.fn();
    w.onerror?.({ preventDefault: prevent, message: "boom" });
    expect(prevent).toHaveBeenCalled();
    expect(w.terminated).toBe(true);
    expect(timersInWorker()).toBe(false);
    vi.advanceTimersByTime(0);
    expect(a).toHaveBeenCalledOnce(); // overdue: at once
    cancelB(); // a cancel after the move still works
    vi.advanceTimersByTime(299);
    expect(c).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(c).toHaveBeenCalledOnce();
    expect(b).not.toHaveBeenCalled();
    // later timers go straight to setTimeout
    const d = vi.fn();
    later(d, 10);
    vi.advanceTimersByTime(10);
    expect(d).toHaveBeenCalledOnce();
  });
});

describe("sleep, recv and pacedSend use the worker", () => {
  it("sleep resolves when the worker says, and rejects on abort with the worker told", async () => {
    const w = new FakeWorker();
    resetTimers(() => w);
    let done = false;
    const s = sleep(1000).then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    w.fire(1);
    await s;
    expect(done).toBe(true);

    const ac = new AbortController();
    const s2 = sleep(1000, ac.signal);
    ac.abort(new Error("stop"));
    await expect(s2).rejects.toThrow("stop");
    expect(w.posted.at(-1)).toEqual({ id: 2 });
  });

  it("recv times out on the worker; a message arriving first cancels the worker's timer", async () => {
    const w = new FakeWorker();
    resetTimers(() => w);
    const p = new QueuePort();
    const r1 = p.recv(500);
    w.fire(1);
    expect(await r1).toBeNull();
    const r2 = p.recv(500);
    p.deliver(Uint8Array.of(0xf0, 0xf7));
    expect(await r2).toEqual(Uint8Array.of(0xf0, 0xf7));
    expect(w.posted).toEqual([{ id: 1, ms: 500 }, { id: 2, ms: 500 }, { id: 2 }]);
  });

  it("pacedSend's default wait is the worker: every wait goes there and the schedule holds", async () => {
    let t = 0;
    const w = new FakeWorker();
    // The worker fires each timer a tick later, with "now" moved on by its wait (a tab whose page timers would
    // not fire at all here: the fake page timers are never advanced).
    w.postMessage = function (msg) {
      FakeWorker.prototype.postMessage.call(this, msg);
      if (msg.ms !== undefined) {
        const ms = msg.ms;
        queueMicrotask(() => {
          if (!this.live.has(msg.id)) return;
          t += ms;
          this.fire(msg.id);
        });
      }
    };
    vi.useFakeTimers();
    resetTimers(() => w);
    const sent: number[] = [];
    const out = { send: (_d: number[] | Uint8Array, ts?: number) => void sent.push(ts ?? -1) };
    const msgs = Array.from({ length: 100 }, () => new Array(100).fill(0)); // 32 ms each at 3125 B/s
    await pacedSend(out, msgs, { now: () => t, aheadMs: 200 });
    expect(sent).toHaveLength(100);
    for (let i = 0; i < sent.length; i++) expect(sent[i]).toBeCloseTo(i * 32, 6);
    expect(t).toBeCloseTo(100 * 32, 6);
    expect(w.posted.filter((m) => m.ms !== undefined).length).toBeGreaterThan(10);
  });
});

describe("yieldNow", () => {
  it("uses setTimeout(0) while the page is visible", async () => {
    vi.useFakeTimers();
    let done = false;
    const y = yieldNow().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    vi.advanceTimersByTime(0);
    await y;
    expect(done).toBe(true);
  });

  it("uses no timer while the page is hidden", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("document", { visibilityState: "hidden" });
    try {
      await yieldNow(); // resolves with the page's timers frozen
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("lagMeter (the hidden-tab note measures, it does not assume)", () => {
  it("reads 0 when every message goes at its planned time, and the largest lag when timers ran late", () => {
    const got: (number | undefined)[] = [];
    const m = lagMeter({ send: (_d, ts) => void got.push(ts) }, [0.1, 0.2, 0.1, 0.1], 1);
    m.output.send([1], 1000);
    m.output.send([2], 1100);
    m.output.send([3], 1300);
    expect(m.lagMs()).toBe(0);
    m.output.send([4], 1900); // planned 1400: 500 ms late
    expect(m.lagMs()).toBe(500);
    expect(got).toEqual([1000, 1100, 1300, 1900]); // passed through unchanged
  });

  it("scales the plan by the Demo unit's speed, and passes clear through", () => {
    const clear = vi.fn();
    const m = lagMeter({ send: () => undefined, clear }, [1, 1], 10);
    m.output.send([1], 0);
    m.output.send([2], 100);
    expect(m.lagMs()).toBe(0);
    m.output.clear?.();
    expect(clear).toHaveBeenCalledOnce();
  });

  it("over a paced stream on the worker, nothing is late", async () => {
    let t = 0;
    const w = new FakeWorker();
    w.postMessage = function (msg) {
      FakeWorker.prototype.postMessage.call(this, msg);
      if (msg.ms !== undefined) {
        const ms = msg.ms;
        queueMicrotask(() => {
          if (!this.live.has(msg.id)) return;
          t += ms;
          this.fire(msg.id);
        });
      }
    };
    resetTimers(() => w);
    const waits = Array.from({ length: 50 }, (_, i) => 0.02 + (i % 3) * 0.01);
    const m = lagMeter({ send: () => undefined }, waits, 1);
    await pacedSend(m.output, waits.map(() => [0xf0, 0xf7]), { now: () => t, aheadMs: 100, delaysMs: waits.map((s) => s * 1000) });
    expect(m.lagMs()).toBeCloseTo(0, 6);
  });
});
