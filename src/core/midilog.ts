/**
 * The MIDI log's record: every message at the page's tap (miditap.ts), both directions, with its time, its first
 * bytes in hex and its meaning in words (midimeaning.ts). It runs from the moment the page loads, on every view,
 * for the Demo units too. The view (MidiLogView.tsx) only shows it.
 *
 * - **Two lists.** "Every message" keeps each message on its own line. The folded list keeps each bulk (the Remote
 *   panel's reads, a sound-ROM read, a firmware stream...) as one counting line that updates where it is, so a long
 *   transfer never pushes the other lines out; a bulk quiet for `groupGapMs` starts a new line when it resumes.
 * - **A size limit.** Each list keeps the last `capBytes` (2 KB) of MIDI bytes, both directions together, oldest out
 *   first, and counts what went by. A folded line weighs as much as its last message.
 * - **Contents not kept.** Only a message's first 16 bytes are kept (and its length). Boot-loader and user-memory
 *   blocks keep their header bytes only: what is copied never carries a file's or the firmware's contents.
 * - **Pause** stops taking new lines (they are counted); **Clear** empties both lists.
 */
import { portTap, type Dir, type MidiTap, type TapEvent } from "./miditap";
import { MidiDecoder, GROUP_NAMES, type Group } from "./midimeaning";

export const LOG_CAP_BYTES = 2048;
export const HEX_BYTES = 16;
/** A bulk quiet for this long starts a new counting line when it resumes. */
export const GROUP_GAP_MS = 5000;

export interface LogLine {
  id: number;
  dir: Dir;
  /** performance.now() of its first and its last message. */
  t: number;
  tLast: number;
  /** Wall-clock time of its first message (for the screen and the copy). */
  at: Date;
  hex: string;
  /** The full length of its (last) message, in bytes. */
  len: number;
  text: string;
  group?: Group;
  /** Messages folded into this line (1 for a single one). */
  count: number;
  /** Their bytes, all together. */
  bytes: number;
  /** Folded lines: messages each way. */
  outs: number;
  ins: number;
}

export interface Dropped {
  messages: number;
  bytes: number;
}

/** "f0 00 00 0e 2d 08 00 f7"; past `show` bytes "… (N bytes)". */
export function hexOf(b: Uint8Array, show = HEX_BYTES): string {
  const n = Math.min(b.length, show);
  let s = "";
  for (let i = 0; i < n; i++) s += (i ? " " : "") + (b[i] as number).toString(16).padStart(2, "0");
  return b.length > n ? `${s} … (${b.length} bytes)` : s;
}

/** What a line weighs against the limit: its (last) message's length, and never nothing (an empty one is a line too). */
const weightOf = (l: LogLine): number => Math.max(l.len, 1);

class Ring {
  lines: LogLine[] = [];
  weight = 0;
  dropped: Dropped = { messages: 0, bytes: 0 };

  constructor(private readonly cap: number) {}

  push(l: LogLine): void {
    this.lines.push(l);
    this.weight += weightOf(l);
    this.trim();
  }

  /** A line's last message changed its weight. */
  reweigh(l: LogLine, oldLen: number): void {
    this.weight += weightOf(l) - Math.max(oldLen, 1);
    this.trim();
  }

  private trim(): void {
    while (this.weight > this.cap && this.lines.length > 1) {
      const l = this.lines.shift() as LogLine;
      this.weight -= weightOf(l);
      this.dropped.messages += l.count;
      this.dropped.bytes += l.bytes;
    }
  }

  clear(): void {
    this.lines = [];
    this.weight = 0;
    this.dropped = { messages: 0, bytes: 0 };
  }
}

export interface LogOptions {
  capBytes?: number;
  groupGapMs?: number;
  now?: () => Date;
}

export class MidiLog {
  readonly all: Ring;
  readonly folded: Ring;
  paused = false;
  /** Messages that went by while paused. */
  skipped = 0;
  private readonly decoder = new MidiDecoder();
  private readonly open = new Map<Group, LogLine>();
  private next = 1;
  private fns = new Set<() => void>();
  private readonly gap: number;
  private readonly now: () => Date;
  private stop: (() => void) | null = null;

  constructor(opts: LogOptions = {}) {
    const cap = opts.capBytes ?? LOG_CAP_BYTES;
    this.all = new Ring(cap);
    this.folded = new Ring(cap);
    this.gap = opts.groupGapMs ?? GROUP_GAP_MS;
    this.now = opts.now ?? (() => new Date());
  }

  /** Start taking what `tap` sees. */
  attach(tap: MidiTap): this {
    this.stop?.();
    this.stop = tap.listen((e) => this.take(e));
    return this;
  }

  detach(): void {
    this.stop?.();
    this.stop = null;
  }

  take(e: TapEvent): void {
    // decoded even while paused, so the writer's last parameters stay known for the call after
    const m = this.decoder.decode(e.dir, e.bytes);
    if (this.paused) {
      this.skipped++;
      return;
    }
    const at = this.now();
    const hex = hexOf(e.bytes, m.hidden !== undefined ? Math.min(m.hidden, HEX_BYTES) : HEX_BYTES);
    const line = (): LogLine => ({
      id: this.next++,
      dir: e.dir,
      t: e.t,
      tLast: e.t,
      at,
      hex,
      len: e.bytes.length,
      text: m.text,
      group: m.group,
      count: 1,
      bytes: e.bytes.length,
      outs: e.dir === "out" ? 1 : 0,
      ins: e.dir === "in" ? 1 : 0,
    });
    this.all.push(line());
    const g = m.group;
    const cur = g ? this.open.get(g) : undefined;
    if (g && cur && this.folded.lines.includes(cur) && e.t - cur.tLast < this.gap) {
      const old = cur.len;
      cur.tLast = e.t;
      cur.count++;
      cur.bytes += e.bytes.length;
      cur.len = e.bytes.length;
      cur.hex = hex;
      cur.text = m.text;
      cur.dir = e.dir;
      if (e.dir === "out") cur.outs++;
      else cur.ins++;
      this.folded.reweigh(cur, old);
    } else {
      const l = line();
      this.folded.push(l);
      if (g) this.open.set(g, l);
    }
    this.changed();
  }

  setPaused(on: boolean): void {
    this.paused = on;
    if (!on) this.skipped = 0;
    this.changed();
  }

  clear(): void {
    this.all.clear();
    this.folded.clear();
    this.open.clear();
    this.skipped = 0;
    this.changed();
  }

  /** Called (at most every `everyMs`) after the log changed; returns an unsubscribe. */
  subscribe(fn: () => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  private pending = false;
  private changed(): void {
    if (this.pending || !this.fns.size) return;
    this.pending = true;
    setTimeout(() => {
      this.pending = false;
      for (const fn of this.fns) fn();
    }, 150);
  }

  /** The log as text for a bug report: a header (page version, firmware, browser), then one line each. */
  toText(opts: { every: boolean; header: string[] }): string {
    const r = opts.every ? this.all : this.folded;
    const out = [...opts.header, ""];
    if (r.dropped.messages) out.push(`(${r.dropped.messages} earlier messages, ${r.dropped.bytes} bytes, went by: the log keeps the last ${LOG_CAP_BYTES} bytes)`);
    for (const l of r.lines) out.push(lineText(l));
    if (this.skipped) out.push(`(${this.skipped} messages went by while paused)`);
    return out.join("\n");
  }
}

export function clock(d: Date): string {
  return `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}

/** "→" to the unit, "←" from it. */
export function arrow(dir: Dir): string {
  return dir === "out" ? "→" : "←";
}

/** One line as text: time, direction, hex, meaning; a folded line with its count. */
export function lineText(l: LogLine): string {
  if (l.count > 1 && l.group) {
    const secs = ((l.tLast - l.t) / 1000).toFixed(1);
    return `${clock(l.at)}  ⇄  ${GROUP_NAMES[l.group]}: ${l.count} messages (${l.outs} out, ${l.ins} in), ${l.bytes} bytes over ${secs} s; last: ${arrow(l.dir)} ${l.hex} · ${l.text}`;
  }
  return `${clock(l.at)}  ${arrow(l.dir)}  ${l.hex}  ·  ${l.text}`;
}

/** The page's log: it takes everything from the page's tap from the moment the page loads. */
export const midiLog = new MidiLog().attach(portTap);
