/**
 * The way to the unit as the driver (monitor.ts) sees it: ask one thing and hear the answer that fits, or null when
 * none came in time. Two kinds: `SessionLine`, over the kit's Session, which is what the page uses; and `RecvLine`
 * (src/sim/line.ts), over a simulated unit with a pretend clock, for jtx-remote's vectors.
 *
 * Every request here belongs to a job of the session (`Unit.run`, `Unit.job`), so nothing of the page can come between
 * a job's messages, and the session's own rules hold for all of them: nothing but a ping before the unit has answered,
 * one ping after a missed answer, nothing at all after the port went, or came back, in the middle of a job.
 */
import { NoAnswer, PortBack, type Exchange, type Session } from "jtx-panel-kit/core/session";

export interface Line {
  /** Run `fn` with the line to itself: the driver's next request waits for it. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>;
  /** Send one message; the first `match`ed message that comes within `ms`, or null. Rejects when the connection ends. */
  ask<T>(message: Uint8Array, match: (m: Uint8Array) => T | undefined, ms: number): Promise<T | null>;
  /** Send at once, out of turn, waiting for nothing (a tab that is closing). */
  sendNow(message: Uint8Array): void;
}

/** One after the other, in the order asked. */
export class Turns {
  private last: Promise<unknown> = Promise.resolve();
  take<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.last.then(fn, fn);
    this.last = run.catch(() => undefined);
    return run;
  }
}

export class SessionLine<A> implements Line {
  private x: Exchange | null = null;
  private turns = new Turns();

  constructor(readonly session: Session<A>) {}

  /** While `fn` runs, the driver's requests go out as part of the session's job that gave `x`. */
  async during<T>(x: Exchange, fn: () => Promise<T>): Promise<T> {
    this.x = x;
    this.turns = new Turns();
    try {
      return await fn();
    } finally {
      if (this.x === x) this.x = null;
    }
  }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.turns.take(fn);
  }

  async ask<T>(message: Uint8Array, match: (m: Uint8Array) => T | undefined, ms: number): Promise<T | null> {
    if (!this.x) throw new Error("a request to the unit outside a job of the page");
    try {
      return await this.x(message, match, ms);
    } catch (e) {
      const { phase } = this.session.status;
      if (e instanceof NoAnswer && !(e instanceof PortBack) && phase !== "unplugged" && phase !== "closed") return null;
      throw e;
    }
  }

  sendNow(message: Uint8Array): void {
    this.session.port.send(message);
  }
}
