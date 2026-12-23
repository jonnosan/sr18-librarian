/**
 * Sending the Remote panel's keys to the unit: one queue per connection, run one at a time, each send under the
 * unit's Web Lock. The drawing (PanelFace.tsx) only says "key down", "key up" and "dial turned by n"; this decides
 * what goes to the unit. No view code here.
 *
 * Every key goes through the app's idle key bytes (src/write/keys.ts): its bit cleared when it goes down, the byte
 * put back (from the read made before the first key went down) when it comes up. The firmware's own debounce makes
 * the key-down, the held bit and the key-up, as for a finger. No writer is loaded and nothing is called for keys.
 *
 * - **Down and up.** A key's bit is cleared when it goes down on the page and put back when it comes up (a click is
 *   both). INC, DEC and the PAGE keys auto-repeat when held, so from the page they are always one short press.
 *   Refused keys (panelLayout.ts) are never sent either way; the key layer refuses them again.
 * - **Held keys (latch).** A latchable key (`LATCHABLE`: MUTE, TAP, ROLL, ERASE, REC, SONG, FILL) pressed with Shift,
 *   or while Latch is on, stays down: its bit stays cleared until it is pressed again, Release all, or the page lets
 *   go by itself. A chord is a latched key, then another pressed: MUTE held + DRUM mutes the drums; TAP held + the
 *   dial edits the tempo. Only MUTE has been held on a unit.
 * - **The page lets go by itself** of every held key (every flipped byte put back) and drops the dial's waiting
 *   steps: on STOP (before STOP is sent), when another step or tab takes the unit, when the view goes away, when the
 *   tab closes (the bytes sent at once), and when the unit has not answered for `SILENT_MS` (2 s). When the port goes
 *   there is nothing to send to: the page says the unit thinks the key is still held until it is restarted or the
 *   page reconnects, and on the next connection it puts the bytes back before any key is sent (`restoreOrphan`,
 *   which Check unit also runs as soon as the unit has answered). A let-go the unit doesn't answer (or that has to
 *   wait for another step's lock) leaves the key held on the page and in the key layer: it is sent again when the
 *   unit next answers, on Release all, and by the tab closing or the port going, so a byte is never forgotten.
 * - **The dial.** Each step is one press of INC or DEC (`DIAL_KEYS`). Steps add up into one signed count (a step
 *   back cancels a step on), at most `DIAL_MAX_PENDING` either way; one press is sent only once the last has been
 *   answered, so a fast spin never piles up. INC and DEC are untested on a unit (claim `dial.inc-dec`, src/tested.ts). While TAP is held they edit the tempo.
 */
import { later } from "../core/timer";
import { KEYS, TESTED_KEYS, running } from "../write/stub";
import { isTested } from "../tested";
import { Panel, readPanel } from "../write/panel";
import { AUTO_REPEAT, IDLE, StuckKey, where, type Flipped } from "../write/keys";
import type { Connection } from "./connection";
import { withUnitLock } from "./guards";
import { DIAL_KEYS, DIAL_MAX_PENDING, LATCHABLE, LATCH_ONLY_NOTE, REFUSED_ON_PANEL, keyName } from "./panelLayout";

/** How long after PLAY or STOP the page reads the run flag to see whether the unit followed. */
export const FOLLOW_MS = 400;
/** Held keys are let go when the unit has not answered for this long. */
export const SILENT_MS = 2000;
/** Keys waiting to be sent, at most: a key pressed faster than the unit answers is refused past this. */
export const QUEUE_MAX = 8;
const LOG_MAX = 8;

export interface KeyLogLine {
  label: string;
  at: Date;
  note?: string;
  bad?: boolean;
}

export interface KeysState {
  /** Keys whose bit is cleared on the unit now (a finger on it, or latched). */
  held: ReadonlySet<number>;
  /** Of those, the ones held by a latch. */
  latched: ReadonlySet<number>;
  /** Dial steps waiting to be sent: + INC, - DEC. */
  pending: number;
  /** What is being sent now, in words. */
  sending: string | null;
  note: { text: string; bad: boolean } | null;
  /** The last keys pressed, newest first. */
  log: KeyLogLine[];
  /** Latch is on: a latchable key pressed stays down. */
  latchMode: boolean;
  /** Keys the unit's idle bytes say are held by someone else (an earlier page or tool): Release all clears them. */
  stuck: readonly number[] | null;
}

type Op =
  | { kind: "down"; code: number; latch: boolean }
  | { kind: "up"; code: number; latch?: boolean }
  | { kind: "tap"; code: number }
  | { kind: "restore" }
  | { kind: "clear" };

const panels = new WeakMap<Connection, Panel>();

/** One Panel per connection (its key layer keeps the idle bytes it read and the keys it holds). */
export function panelFor(conn: Connection): Panel {
  let p = panels.get(conn);
  if (!p) {
    p = new Panel(conn.unit);
    panels.set(conn, p);
  }
  return p;
}

const controllers = new WeakMap<Connection, PanelKeys>();

/** The connection's key sender (one per connection, so held keys survive the view being drawn again). */
export function keysFor(conn: Connection): PanelKeys {
  let k = controllers.get(conn);
  if (!k) {
    k = new PanelKeys(conn);
    controllers.set(conn, k);
  }
  return k;
}

/**
 * What the page last said when a port went with keys held, and the bytes it left flipped: kept past the connection,
 * so the Remote panel still says it while no port is there, and the next connection puts them back first.
 */
let orphan: { text: string; flipped: Flipped | null } | null = null;
export function heldWhenPortWent(): string | null {
  return orphan?.text ?? null;
}

/** "MUTE" / "MUTE and TAP" / "MUTE, TAP and SONG". */
function names(codes: Iterable<number>): string {
  const n = [...codes].map(keyName);
  return n.length <= 1 ? (n[0] ?? "") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
}

const stillHeld = (who: string, n: number) =>
  `the unit thinks ${who} ${n === 1 ? "is" : "are"} still held until it is restarted or the page reconnects`;

/**
 * Every key sender that may hold a key. The tab closing lets go of them all at once (`releaseNow`), wherever the
 * view is: a page that is being closed runs no more of its own code, so the bytes can't wait their turn.
 */
const live = new Set<PanelKeys>();
let unloadHooked = false;
function hookUnload(): void {
  if (unloadHooked || typeof window === "undefined") return;
  unloadHooked = true;
  // beforeunload: let go now; ask first only if a key couldn't be let go (another holder of the unit), so the owner
  // can stay and press it. pagehide: the same, for a page closed without beforeunload. pageshow: a page kept and
  // shown again (back/forward cache) may send keys again.
  window.addEventListener("beforeunload", (e) => {
    let stuck = false;
    for (const k of live) if (!k.releaseNow()) stuck = true;
    if (stuck) e.preventDefault();
  });
  window.addEventListener("pagehide", () => {
    for (const k of live) k.releaseNow();
  });
  window.addEventListener("pageshow", () => {
    for (const k of live) k.reopen();
  });
}

export class PanelKeys {
  private held = new Set<number>();
  private latched = new Set<number>();
  /** Keys whose next up from the page is not sent (it ends the press that let go of a latch, a tap, a refused down). */
  private swallow = new Set<number>();
  private queue: Op[] = [];
  private pending = 0;
  private running = false;
  private sending: string | null = null;
  private note: { text: string; bad: boolean } | null = null;
  private log: KeyLogLine[] = [];
  private latchMode = false;
  private busy = false;
  /** When the unit last answered anything this page asked (a read, a key). */
  private lastAnswer = performance.now();
  private watchdog: (() => void) | null = null;
  private fns = new Set<() => void>();
  private gone = false;
  /** The tab is closing and the bytes went at once: nothing more is flipped until the page is shown again. */
  private closed = false;
  /** The key of the op on its way to the unit now, and its kind. */
  private inflight: { code: number; kind: Op["kind"] | "step" } | null = null;
  /** The last read found the unit's lock held by another tab or step. */
  private elsewhere = false;
  /** Bytes an earlier connection left flipped: put back before any key is sent. */
  private restore: Flipped | null = null;
  /** The unit's idle bytes say a key is held by someone else (StuckKey): Release all puts the boot value back. */
  private stuck: number[] | null = null;
  /** Keys whose let-go wasn't answered (or had to wait for the lock): still held, sent again when the unit answers. */
  private retry = new Set<number>();
  /** The `lastAnswer` the silence watchdog last let go for: it lets go once per silence, not every tick of it. */
  private silentFor = -1;

  constructor(
    readonly conn: Connection,
    private readonly opts: { followMs?: number; silentMs?: number } = {},
  ) {
    if (conn.signal.aborted) this.gone = true;
    else {
      conn.signal.addEventListener("abort", () => this.portGone(), { once: true });
      live.add(this);
      hookUnload();
      // a port that went with keys held: the next connection says so, and puts the bytes back before anything else
      if (orphan) {
        this.note = { text: orphan.text, bad: true };
        this.restore = orphan.flipped;
        orphan = null;
        if (this.restore) this.enqueue({ kind: "restore" });
      }
    }
  }

  state(): KeysState {
    return {
      held: new Set(this.held),
      latched: new Set(this.latched),
      pending: this.pending,
      sending: this.sending,
      note: this.note,
      log: this.log,
      latchMode: this.latchMode,
      stuck: this.stuck,
    };
  }

  subscribe(fn: () => void): () => void {
    this.fns.add(fn);
    return () => this.fns.delete(fn);
  }

  private changed(): void {
    for (const fn of this.fns) fn();
  }

  private say(text: string | null, bad = false): void {
    this.note = text === null ? null : { text, bad };
  }

  /** Anything held or waiting (the poller keeps reading while so, for the 2 s rule). */
  active(): boolean {
    return this.held.size > 0 || this.latched.size > 0 || this.pending !== 0 || this.queue.length > 0 || this.running;
  }

  setLatchMode(on: boolean): void {
    this.latchMode = on;
    this.changed();
  }

  /** A step of this page (or another tab) is using the unit: nothing is sent, held keys are let go first. */
  setBusy(on: boolean): void {
    if (on && !this.busy) this.lockLost("another step of this page is using the unit");
    this.busy = on;
  }

  /** The unit answered a read: it is there (and a restore held back until it answered can go now). */
  heard(): void {
    this.lastAnswer = performance.now();
    if (this.restore && !this.queue.some((o) => o.kind === "restore") && this.inflight?.kind !== "restore") this.enqueue({ kind: "restore" });
    // a let-go the unit didn't answer: the key is still counted as held, so its byte is sent back again now
    let again = false;
    for (const c of this.retry) {
      if (!this.held.has(c)) this.retry.delete(c);
      else if (!this.queue.some((o) => o.kind === "up" && o.code === c) && !(this.inflight?.kind === "up" && this.inflight.code === c)) {
        this.queue.push({ kind: "up", code: c });
        again = true;
      }
    }
    if (again) {
      this.kick();
      this.changed();
    }
  }

  /**
   * The unit has just answered Check unit: put back what an earlier connection left flipped, now, before anything
   * else is sent. Resolves when done, or after about 10 s.
   */
  async restoreOrphan(): Promise<void> {
    if (!this.restore) return;
    this.heard();
    for (let i = 0; i < 400 && this.restore && !this.gone && (this.running || this.queue.length); i++) {
      await new Promise<void>((r) => later(r, 25));
    }
  }

  /** The page was shown again after it was hidden for closing (back/forward cache): keys may go again. */
  reopen(): void {
    this.closed = false;
    panelFor(this.conn).keys.blocked = false;
  }

  // ---- what the page's drawing says --------------------------------------------------------------------------
  keyDown(code: number, opts: { latch?: boolean } = {}): void {
    if (REFUSED_ON_PANEL.has(code) || this.gone) return this.skipNextUp(code);
    if (this.closed) this.reopen(); // a key pressed on the page: the tab didn't close after all (Stay was chosen)
    const name = keyName(code);
    if (this.latched.has(code)) {
      // pressed again: lets go of the latch; the up of this press is not sent again
      this.swallow.add(code);
      this.latched.delete(code);
      this.enqueue({ kind: "up", code, latch: true });
      return;
    }
    const wantLatch = !!opts.latch || this.latchMode;
    if (wantLatch && !LATCHABLE.has(code)) this.say(`${name} was pressed, not held. ${LATCH_ONLY_NOTE}`);
    const latch = wantLatch && LATCHABLE.has(code);
    if (code === KEYS.STOP) {
      // STOP lets go of everything first and drops the dial's steps
      this.dropDial("STOP");
      this.letGoAll(null);
    }
    if (AUTO_REPEAT.has(code)) {
      // INC, DEC and the PAGE keys repeat when held: from the page, always one short press; the page's up is not sent
      this.swallow.add(code);
      this.enqueue({ kind: "tap", code });
      return;
    }
    if (!this.enqueue({ kind: "down", code, latch })) this.skipNextUp(code);
    else if (latch) this.latched.add(code); // held from now on: the page's up for this press is not sent
  }

  keyUp(code: number): void {
    if (this.swallow.delete(code)) return;
    if (this.latched.has(code)) return; // held by its latch: the up waits for the next press, or Release all
    this.enqueue({ kind: "up", code });
  }

  /** The dial turned `n` steps (+ clockwise: INC; - anticlockwise: DEC). */
  turn(n: number): void {
    if (!n || this.gone) return;
    if (this.closed) this.reopen(); // the tab didn't close after all
    if (this.busy) {
      this.say("The dial wasn't sent: another step of this page is using the unit.", true);
      return this.changed();
    }
    const want = this.pending + n;
    this.pending = Math.max(-DIAL_MAX_PENDING, Math.min(DIAL_MAX_PENDING, want));
    if (want !== this.pending) this.say(`The dial is ahead of the unit: at most ${DIAL_MAX_PENDING} steps wait, the rest were dropped.`);
    this.kick();
    this.changed();
  }

  /** Release all: every held key let go (every flipped byte put back), the dial's waiting steps dropped. */
  releaseAll(why: string | null = null): void {
    this.dropDial(why);
    this.letGoAll(why);
    if (this.stuck && !this.queue.some((o) => o.kind === "clear")) this.queue.push({ kind: "clear" });
    this.kick();
    this.changed();
  }

  /** Another step or tab took the unit, or the view went away: let go of everything. */
  lockLost(why: string): void {
    if (!this.active()) return;
    this.releaseAll(`${why}: the page let go of every held key and dropped the dial's steps.`);
  }

  /** The view goes away (another view chosen): held keys are let go. */
  dispose(): void {
    if (this.active()) this.releaseAll("The Panel was left: the page let go of every held key.");
  }

  /** What the last read found: another tab or step holds the unit (then nothing may be sent out of turn). */
  setHeldElsewhere(on: boolean): void {
    this.elsewhere = on;
  }

  /**
   * The tab is closing: every flipped idle byte put back at once (`SR18.pokesAtOnce`), the key on its way included,
   * since a closing page runs no more of its own code. The dial's steps and the queue are dropped. Not while another
   * step or tab has the unit (frames sent out of turn could land between its own): then false, so the browser asks
   * first. True when nothing is left held.
   */
  releaseNow(): boolean {
    const p = panelFor(this.conn);
    const codes = new Set(this.held);
    for (const c of p.keys.held.keys()) codes.add(c);
    const k = this.inflight?.kind;
    if (this.inflight && (k === "down" || k === "tap" || k === "step") && p.keys.idle) codes.add(this.inflight.code);
    // bytes an earlier connection left flipped and not put back yet go back too (the tab is their last chance)
    const fix = this.restore;
    this.pending = 0;
    this.queue = [];
    if ((!codes.size && !fix) || this.gone) return true;
    const who = names(new Set([...codes, ...(fix?.codes ?? [])]));
    const n = new Set([...codes, ...(fix?.codes ?? [])]).size;
    if (this.busy || this.elsewhere) {
      this.say(`${who} couldn't be let go as the tab closed: another step or tab has the unit. Stay, and press Release all when it is done, or ${who} on the unit.`, true);
      this.changed();
      return false;
    }
    const idle = p.keys.idle;
    const put = new Map<number, number>();
    if (idle) for (const c of codes) put.set(where(c)[0], idle[where(c)[0]] as number);
    if (fix) for (const c of fix.codes) if (!put.has(where(c)[0])) put.set(where(c)[0], fix.idle[where(c)[0]] as number);
    const frames = [...put].sort((a, b) => a[0] - b[0]).map(([r, b]) => [IDLE + r, b] as const);
    let sent = false;
    try {
      sent = this.conn.unit.pokesAtOnce(frames);
    } catch {
      sent = false;
    }
    p.keys.blocked = true; // a down on its way stops before its poke
    if (sent) {
      this.closed = true;
      this.held.clear();
      this.latched.clear();
      p.keys.held.clear();
      this.retry.clear();
      this.restore = null;
      this.say(`The tab was closing: the page let go of ${who}.`);
    } else {
      this.say(`${who} couldn't be let go as the tab closed: ${stillHeld(who, n)}.`, true);
    }
    this.changed();
    return sent;
  }

  // ---- the queue -------------------------------------------------------------------------------------------
  /** The page's next up for this key is not sent (its down didn't go), unless that up is queued already. */
  private skipNextUp(code: number): void {
    if (!this.queue.some((o) => o.kind === "up" && o.code === code)) this.swallow.add(code);
    this.changed();
  }

  private dropDial(why: string | null): void {
    if (this.pending && why) this.say(`${Math.abs(this.pending)} dial step${Math.abs(this.pending) === 1 ? "" : "s"} dropped (${why}).`);
    this.pending = 0;
  }

  private letGoAll(why: string | null): void {
    // a down on its way now is held as soon as it lands: its up is queued after it
    const onItsWay = this.inflight?.kind === "down" ? this.inflight.code : null;
    const queuedDowns = this.queue.flatMap((o) => (o.kind === "down" ? [o.code] : []));
    const wasHeld = [...this.held, ...queuedDowns, ...(onItsWay === null ? [] : [onItsWay])];
    // downs and taps not yet sent never go; ups for every key held
    this.queue = this.queue.filter((o) => o.kind === "up" || o.kind === "restore" || o.kind === "clear");
    for (const c of wasHeld) {
      const latch = this.latched.delete(c);
      if ((this.held.has(c) || c === onItsWay) && !this.queue.some((o) => o.kind === "up" && o.code === c)) this.queue.push({ kind: "up", code: c, latch });
    }
    if (why && wasHeld.length) this.say(why);
    this.kick();
  }

  private enqueue(op: Op): boolean {
    if (this.queue.length >= QUEUE_MAX && (op.kind === "down" || op.kind === "tap")) {
      this.say(`${keyName(op.code)} wasn't sent: keys are coming faster than the unit answers.`, true);
      this.changed();
      return false;
    }
    if (op.kind === "restore") this.queue.unshift(op);
    else this.queue.push(op);
    this.kick();
    this.changed();
    return true;
  }

  private kick(): void {
    if (!this.running) void this.run();
    this.arm();
  }

  /** While anything is held or waiting: let go when the unit has been silent for SILENT_MS. */
  private arm(): void {
    if (this.watchdog || !this.active()) return;
    const silent = this.opts.silentMs ?? SILENT_MS;
    const tick = () => {
      this.watchdog = null;
      if (!this.active() || this.gone) return;
      if (performance.now() - this.lastAnswer >= silent && this.lastAnswer !== this.silentFor && (this.held.size || this.pending)) {
        this.silentFor = this.lastAnswer; // once per silence: a let-go that fails is sent again when the unit answers
        const who = names(this.held);
        const n = this.held.size;
        this.dropDial("the unit stopped answering");
        this.letGoAll(null);
        this.say(
          `The unit hasn't answered for ${silent / 1000} s, so the page let go of ${who || "the dial"}. ` +
            (n ? `If the unit didn't hear it, ${stillHeld(who, n)}.` : "If the unit didn't hear it, press STOP on the unit."),
          true,
        );
        this.changed();
      }
      this.watchdog = later(tick, 250);
    };
    this.watchdog = later(tick, 250);
  }

  private portGone(): void {
    this.gone = true;
    live.delete(this);
    const p = panelFor(this.conn);
    const codes = new Set([...this.held, ...p.keys.held.keys()]);
    const k = this.inflight?.kind;
    if (this.inflight && (k === "down" || k === "tap" || k === "step") && p.keys.idle) codes.add(this.inflight.code);
    const idle = p.keys.idle ? [...p.keys.idle] : null;
    this.queue = [];
    this.pending = 0;
    this.held.clear();
    this.latched.clear();
    this.retry.clear();
    if (codes.size) {
      const who = names(codes);
      this.say(`The MIDI port went while ${who} ${codes.size === 1 ? "was" : "were"} held: ${stillHeld(who, codes.size)}.`, true);
      orphan = { text: this.note!.text, flipped: idle ? { idle, codes: [...codes] } : null };
    } else if (this.restore) {
      orphan = { text: this.note?.text ?? "", flipped: this.restore }; // still not put back: the next connection tries
    }
    this.changed();
  }

  private async run(): Promise<void> {
    this.running = true;
    try {
      for (;;) {
        if (this.gone) return;
        const op = this.queue.shift();
        if (op) {
          await this.send(op);
          continue;
        }
        if (this.pending !== 0) {
          await this.step();
          continue;
        }
        return;
      }
    } finally {
      this.running = false;
      this.sending = null;
      this.changed();
    }
  }

  /** Under the unit's lock. Letting go never waits for `busy`: a flipped byte goes back whenever the lock allows. */
  private async locked<T>(fn: () => Promise<T>, lettingGo = false): Promise<T | "busy"> {
    if (this.busy && !lettingGo) return "busy";
    return withUnitLock(fn);
  }

  private addLog(line: KeyLogLine): void {
    this.log = [line, ...this.log].slice(0, LOG_MAX);
  }

  /** Before a key goes: what an earlier connection left flipped is put back first. False when it couldn't be. */
  private async restoreFirst(): Promise<boolean> {
    if (!this.restore) return true;
    const f = this.restore;
    const p = panelFor(this.conn);
    try {
      const got = await this.conn.unit.peek(IDLE, 8);
      const rows = new Set(f.codes.map((c) => where(c)[0]).filter((r) => got[r] !== f.idle[r]));
      if (rows.size) await p.keys.restoreFrom({ idle: f.idle, codes: f.codes.filter((c) => rows.has(where(c)[0])) });
      this.restore = null;
      this.say(`The page put back the key bytes it had left flipped when the port went: ${names(f.codes)} let go.`);
      return true;
    } catch (e) {
      this.say(`${names(f.codes)} couldn't be let go yet (${e instanceof Error ? e.message : String(e)}): the page tries again once the unit answers.`, true);
      return false;
    }
  }

  private async sendFix(op: { kind: "restore" | "clear" }): Promise<void> {
    const p = panelFor(this.conn);
    this.sending = op.kind === "restore" ? "the keys left held" : "the stuck keys";
    this.inflight = { code: 0, kind: op.kind };
    this.changed();
    try {
      const r = await this.locked(async () => {
        if (op.kind === "restore") return this.restoreFirst();
        const was = await p.keys.clearStuck();
        this.stuck = null;
        this.say(was.length ? `The page put the boot value back into the idle key bytes: ${names(was)} let go.` : "No key was held through the idle bytes.");
        return true;
      }, true);
      if (r === "busy") this.say("The keys left held couldn't be let go yet: the unit is busy with another step or tab.", true);
      else if (r) this.lastAnswer = performance.now();
    } catch (e) {
      this.say(`The stuck keys couldn't be let go: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      this.sending = null;
      this.inflight = null;
      this.changed();
    }
  }

  private async send(op: Op): Promise<void> {
    if (op.kind === "restore" || op.kind === "clear") return this.sendFix(op);
    const p = panelFor(this.conn);
    const name = keyName(op.code);
    if (op.kind === "up" && !this.held.has(op.code)) {
      this.swallow.delete(op.code); // its down never went out (or this key was let go already)
      return;
    }
    if (op.kind !== "up" && this.closed) return;
    this.sending = op.kind === "up" ? `${name} (let go)` : name;
    this.inflight = { code: op.code, kind: op.kind };
    this.changed();
    const at = new Date();
    try {
      const r = await this.locked(async () => {
        if (op.kind !== "up" && !(await this.restoreFirst())) throw new Error("the keys an earlier connection left held are not let go yet");
        if (op.kind === "down") {
          // PLAY (PAUSE) plays a stopped unit and pauses a playing one: the run flag first, to know which to expect
          if (op.code === KEYS.PLAY) this.playFrom = await running(this.conn.unit);
          await p.keyDown(op.code);
        } else if (op.kind === "tap") await p.press(op.code);
        else await p.keyUp(op.code);
      }, op.kind === "up");
      if (r === "busy") {
        if (op.kind === "down") {
          this.latched.delete(op.code);
          this.skipNextUp(op.code);
        }
        if (op.kind !== "up") this.say(`Not sent: the unit is busy with another step or another tab of this page (a backup, a write or a flash).`, true);
        else {
          this.retry.add(op.code); // sent again once the unit answers a read
          this.say(`${name} couldn't be let go: the unit is busy with another step or tab. Press Release all when it is done; until then ${stillHeld(name, 1)}.`, true);
        }
        return;
      }
      this.lastAnswer = performance.now();
      if (op.kind === "down") {
        this.held.add(op.code);
        this.retry.delete(op.code); // held on purpose again
        if (op.latch) this.addLog({ label: `${name} held`, at });
        if (this.closed) this.enqueue({ kind: "up", code: op.code }); // landed after the tab let go: let go of it too
        this.arm();
        return;
      }
      if (op.kind === "tap") {
        this.addLog({ label: name, at });
        return;
      }
      this.held.delete(op.code);
      this.retry.delete(op.code);
      const line: KeyLogLine = { label: op.latch ? `${name} let go` : name, at };
      this.addLog(line);
      if (op.code === KEYS.PLAY || op.code === KEYS.STOP) await this.follow(op.code, line, op.code === KEYS.PLAY && this.playFrom === true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (op.kind !== "up") {
        if (op.kind === "down") {
          this.latched.delete(op.code);
          this.skipNextUp(op.code);
        }
        if (e instanceof StuckKey) {
          this.stuck = e.keys;
          this.say(`${name} was not sent: the unit's idle key bytes say ${names(e.keys)} ${e.keys.length === 1 ? "is" : "are"} held already (left by an earlier page or tool). Release all puts them back.`, true);
        } else this.say(`${name} was not sent: ${msg}`, true);
      } else {
        // the unit didn't answer the let-go: the key stays held, here and in the key layer, so the next answer from
        // the unit, Release all, the tab closing and the port going all put its byte back (never forgotten)
        this.latched.delete(op.code);
        this.retry.add(op.code);
        // a note already saying why (the unit went silent) stays: it names the key too
        if (!this.note?.bad) this.say(`${name} couldn't be let go (${msg}): the page tries again when the unit answers; until then ${stillHeld(name, 1)}.`, true);
      }
    } finally {
      this.sending = null;
      this.inflight = null;
      this.changed();
    }
  }

  /** The run flag read just before PLAY (PAUSE) went down: playing then means this PLAY pauses. */
  private playFrom: boolean | null = null;

  /**
   * After PLAY or STOP: read the run flag and say whether the unit followed. PLAY (19) on a playing unit pauses it
   * (seen on a unit), and it has started a stopped pattern and continued a stopped song; from a song's top it is
   * untested, as is STOP (20), and their notes say so.
   */
  private async follow(code: number, line: KeyLogLine, pausing: boolean): Promise<void> {
    const want = code === KEYS.PLAY && !pausing;
    await new Promise<void>((r) => later(r, this.opts.followMs ?? FOLLOW_MS));
    const run = await this.locked(() => readPanel(this.conn.unit)).catch(() => "busy" as const);
    if (run === "busy") return;
    this.lastAnswer = performance.now();
    this.lastRead = run;
    const untested = pausing
      ? ""
      : code === KEYS.PLAY
        ? isTested("play.song-from-top") ? "" : ` (code ${code} has started a stopped unit; a song from its top is untested)`
        : TESTED_KEYS.has(code) ? "" : ` (code ${code}, untested)`;
    if (run.running === want) {
      line.note = want ? "the unit is playing" : pausing ? "the unit paused" : "the unit stopped";
      line.bad = false;
    } else {
      line.note = want ? `the unit is not playing${untested}` : `the unit is still playing${untested}`;
      line.bad = true;
    }
    this.log = [...this.log];
  }

  /** The read made after PLAY or STOP, for the screen. */
  lastRead: { screen: string; running: boolean } | null = null;

  /** One dial step: one press of INC or DEC, sent once the last has been answered. */
  private async step(): Promise<void> {
    const up = this.pending > 0;
    const code = up ? DIAL_KEYS.inc : DIAL_KEYS.dec;
    const p = panelFor(this.conn);
    // This step leaves the waiting count as it goes: a turn back meanwhile counts against the steps still waiting,
    // not against this one, which is on its way whatever happens.
    this.pending += up ? -1 : 1;
    if (this.closed) return;
    const tempo = this.held.has(KEYS.TAP as number);
    this.sending = `dial ${up ? "INC" : "DEC"}${tempo ? " (tempo: TAP held)" : ""}`;
    this.inflight = { code, kind: "step" };
    this.changed();
    try {
      const r = await this.locked(async () => {
        if (!(await this.restoreFirst())) throw new Error("the keys an earlier connection left held are not let go yet");
        await p.press(code);
      });
      if (r === "busy") {
        this.dropDial("another step or tab is using the unit");
        this.say(`The dial's steps were dropped: another step or tab is using the unit.`, true);
        return;
      }
      this.lastAnswer = performance.now();
    } catch (e) {
      this.pending = 0;
      this.say(`The dial's steps were dropped: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      this.inflight = null;
    }
  }
}
