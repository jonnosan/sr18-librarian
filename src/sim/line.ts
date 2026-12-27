/**
 * The driver over a port that is read message by message (`recv`, `drain`), as jtx-remote's Python reads its own. The
 * simulator answers that way too, on a pretend clock that a wait moves on, so jtx-remote's transcripts can be replayed
 * against the page's driver byte for byte. Only the tests use this: the page's requests go through the kit's Session
 * (src/core/line.ts).
 */
import { type Line, Turns } from "../core/line";

export interface RecvPort {
  send(msg: ArrayLike<number>): void;
  /** One whole received message, or null if none arrives within `ms`. */
  recv(ms: number, signal?: AbortSignal): Promise<Uint8Array | null>;
  /** Throw away everything received and not yet read. */
  drain(): void;
}

export class RecvLine implements Line {
  private readonly turns = new Turns();

  constructor(
    readonly port: RecvPort,
    /** The clock (ms) for reply deadlines. */
    private readonly now: () => number = () => performance.now(),
    private readonly signal?: AbortSignal,
  ) {}

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.turns.take(fn);
  }

  async ask<T>(message: Uint8Array, match: (m: Uint8Array) => T | undefined, ms: number): Promise<T | null> {
    this.port.drain();
    this.sendNow(message);
    const end = this.now() + ms;
    for (;;) {
      const left = end - this.now();
      if (left <= 0) return null;
      this.signal?.throwIfAborted();
      const m = await this.port.recv(left, this.signal);
      const got = m ? match(m) : undefined;
      if (got !== undefined) return got;
    }
  }

  sendNow(message: Uint8Array): void {
    this.signal?.throwIfAborted();
    this.port.send(message);
  }
}
