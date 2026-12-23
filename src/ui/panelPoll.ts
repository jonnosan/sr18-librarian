/**
 * The Remote panel's reads: the unit's screen (its text, indicators and lights) and run flag, four peeks about three
 * times a second, each read under the unit's
 * Web Lock taken only if free. No view code here: the view says when to read (`setActive`) and is told what came
 * back.
 *
 * - While another step of the page or another tab holds the lock, a read is skipped and `onHeld(true)` says so.
 * - A real unit that hasn't answered a ping as V2.07 on this connection is sent nothing (`onWaiting`).
 * - A read that fails stops the reads (`onError`): no retry loop on a unit that doesn't answer.
 * - `skip()` true (a key being sent) skips a read without stopping.
 */
import { later } from "../core/timer";
import { readPanel } from "../write/panel";
import type { Connection } from "./connection";
import { withUnitLock } from "./guards";
import type { DisplayState } from "../write/display";

/** Milliseconds from the start of one read to the start of the next (about 3 a second). */
export const POLL_MS = 333;
/** The least gap between two reads, however slow the last one was: the line is never kept busy by the panel alone. */
export const POLL_GAP_MS = 150;

/** The screen as text, the run flag, and the screen's fields, indicators and the lights (null: not read). */
export type PanelRead = { screen: string; running: boolean; display?: DisplayState | null };

export interface PollEvents {
  onRead(r: PanelRead): void;
  onHeld(held: boolean): void;
  onWaiting(waiting: boolean): void;
  onError(message: string): void;
  /** A key is being sent: skip this read. */
  skip(): boolean;
}

export class PanelPoller {
  private stopped = true;
  private cancel: (() => void) | null = null;

  constructor(
    readonly conn: Connection,
    private readonly ev: PollEvents,
  ) {}

  get running(): boolean {
    return !this.stopped;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.tick();
  }

  stop(): void {
    this.stopped = true;
    this.cancel?.();
    this.cancel = null;
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;
    const { conn, ev } = this;
    const t0 = performance.now();
    // Until the unit has answered a ping as V2.07, the page sends it nothing but pings (Check unit sends them).
    const unanswered = conn.unit.requireAnswer && !conn.unit.answered;
    ev.onWaiting(unanswered);
    if (!ev.skip() && !unanswered) {
      try {
        const r = await withUnitLock(() => readPanel(conn.unit), 0);
        if (this.stopped) return;
        if (r === "busy") ev.onHeld(true);
        else {
          ev.onHeld(false);
          ev.onRead(r);
        }
      } catch (e) {
        if (this.stopped) return;
        this.stopped = true;
        ev.onError(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    if (!this.stopped) this.cancel = later(() => void this.tick(), Math.max(POLL_GAP_MS, POLL_MS - (performance.now() - t0)));
  }
}
