/**
 * The page's one MIDI tap: every message the page sends to a unit and every message that comes back, seen where it
 * crosses the port, whatever sent it (a check, the Remote panel, a backup, a firmware stream, a restore) and whatever
 * the port is (a Web MIDI port or a Demo unit). The MIDI log (midilog.ts) listens here; nothing else does.
 *
 * - "out" is to the unit, "in" is from it.
 * - The real port taps its `send`, its timestamped output (the paced streams) and every input event as the browser
 *   delivered it (before reassembly, so clock and other real-time bytes show too). The Demo unit taps what it is sent
 *   and what it answers.
 * - A listener's bug never stops the MIDI: it is caught and dropped.
 */

export type Dir = "out" | "in";

export interface TapEvent {
  dir: Dir;
  bytes: Uint8Array;
  /** performance.now() when it crossed the port (for a timestamped send: when it was handed over). */
  t: number;
}

export class MidiTap {
  private fns = new Set<(e: TapEvent) => void>();

  emit(dir: Dir, data: ArrayLike<number>, t: number = performance.now()): void {
    if (!this.fns.size) return;
    const e: TapEvent = { dir, bytes: Uint8Array.from(data), t };
    for (const fn of this.fns) {
      try {
        fn(e);
      } catch {
        /* the log's bug must not stop the MIDI */
      }
    }
  }

  listen(fn: (e: TapEvent) => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }
}

/** The page's tap: every connection reports to it. */
export const portTap = new MidiTap();
