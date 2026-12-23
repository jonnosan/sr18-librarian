/**
 * Sending the Remote panel's keys to the unit: one queue per connection, run one at a time, each send under the
 * unit's Web Lock. The drawing (PanelFace.tsx) only says "key down", "key up" and "dial turned by n"; this decides
 * what goes to the unit. No view code here.
 *
 * - **Down and up.** A key-down is sent when the key goes down on the page and its key-up when it comes up (a click
 *   is both). An up is sent only for a key whose down went out. Refused keys (panelLayout.ts) are never sent either
 *   way; the Panel (src/write/panel.ts) refuses them again.
 * - **Held keys (latch).** A latchable key (`LATCHABLE`, MUTE only to start) pressed with Shift, or while Latch is on,
 *   stays down: its up is sent when it is pressed again, on Release all, and whenever the page lets go by itself.
 * - **The page lets go by itself** of every held key, and drops the dial's waiting steps: on STOP (before STOP is
 *   sent), when another step or tab takes the unit, when the view goes away or the tab closes, and when the unit has
 *   not answered for `SILENT_MS` (2 s). When the port goes there is nothing to send to: the page says so, and that
 *   the unit may still hold the key.
 * - **The dial.** Each step is one press of INC or DEC (`DIAL_KEYS`). Steps add up into one signed count (a step
 *   back cancels a step on), at most `DIAL_MAX_PENDING` either way; one press is sent only once the last has been
 *   answered, so a fast spin never piles up. INC and DEC are untested on a unit.
 */
import { later } from "../core/timer";
import { KEYS, TESTED_KEYS, running } from "../write/stub";
import { Panel, readPanel } from "../write/panel";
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
  /** Keys whose key-down went out and whose key-up hasn't (a finger on it, or latched). */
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
}

type Op = { kind: "down"; code: number; latch: boolean } | { kind: "up"; code: number; latch?: boolean };

const panels = new WeakMap<Connection, Panel>();

/** One Panel per connection, so the writer is loaded once (jtx-remote's Panel loads it when made). */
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
 * What the page last said when a port went with keys held ("the unit may still hold MUTE"): kept past the
 * connection, so the Remote panel still says it while no port is there, and the next connection starts with it.
 */
let orphanNote: { text: string; bad: boolean } | null = null;
export function heldWhenPortWent(): string | null {
  return orphanNote?.text ?? null;
}

/**
 * Every key sender that may hold a key. The tab closing lets go of them all at once (`releaseNow`), wherever the
 * view is: a page that is being closed runs no more of its own code, so the key-ups can't wait their turn.
 */
const live = new Set<PanelKeys>();
let unloadHooked = false;
function hookUnload(): void {
  if (unloadHooked || typeof window === "undefined") return;
  unloadHooked = true;
  // beforeunload: let go now; ask first only if a key couldn't be let go (another holder of the unit), so the owner
  // can stay and press it. pagehide: the same, for a page closed without beforeunload.
  window.addEventListener("beforeunload", (e) => {
    let stuck = false;
    for (const k of live) if (!k.releaseNow()) stuck = true;
    if (stuck) e.preventDefault();
  });
  window.addEventListener("pagehide", () => {
    for (const k of live) k.releaseNow();
  });
}

export class PanelKeys {
  private held = new Set<number>();
  private latched = new Set<number>();
  /** Keys whose next up from the page is not sent (it ends the press that let go of a latch, or a refused down). */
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
  /** The first dial step of a burst checks the writer is still in RAM; the rest don't. */
  private checked = false;
  private gone = false;
  /** The key of the op on its way to the unit now (a down, an up, or a dial step's press), and its kind. */
  private inflight: { code: number; kind: Op["kind"] | "step" } | null = null;
  /** Downs on their way when the page let go at once (`releaseNow`): not counted as held when they land. */
  private releasedInFlight = new Set<number>();
  /** The last read found the unit's lock held by another tab or step. */
  private elsewhere = false;

  constructor(
    readonly conn: Connection,
    private readonly opts: { followMs?: number; silentMs?: number } = {},
  ) {
    if (conn.signal.aborted) this.gone = true;
    else {
      conn.signal.addEventListener("abort", () => this.portGone(), { once: true });
      live.add(this);
      hookUnload();
      // a port that went with keys held: the next connection still says so, once
      if (orphanNote) {
        this.note = orphanNote;
        orphanNote = null;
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

  /** The unit answered a read: it is there. */
  heard(): void {
    this.lastAnswer = performance.now();
  }

  // ---- what the page's drawing says --------------------------------------------------------------------------
  keyDown(code: number, opts: { latch?: boolean } = {}): void {
    if (REFUSED_ON_PANEL.has(code) || this.gone) return this.skipNextUp(code);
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

  /** Release all: every held key's up, the dial's waiting steps dropped. */
  releaseAll(why: string | null = null): void {
    this.dropDial(why);
    this.letGoAll(why);
    this.changed();
  }

  /** Another step or tab took the unit, or the view went away: let go of everything. */
  lockLost(why: string): void {
    if (!this.active()) return;
    this.releaseAll(`${why}: the page let go of every held key and dropped the dial's steps.`);
  }

  /** The view goes away (another view chosen): held keys are let go. */
  dispose(): void {
    if (this.active()) this.releaseAll("The Remote panel was left: the page let go of every held key.");
  }

  /** What the last read found: another tab or step holds the unit (then nothing may be sent out of turn). */
  setHeldElsewhere(on: boolean): void {
    this.elsewhere = on;
  }

  /**
   * The tab is closing: every held key's up, and that of the key on its way, sent at once (`Panel.keyUpAtOnce`),
   * since a closing page runs no more of its own code. The dial's steps and the queue are dropped. Not while
   * another step or tab has the unit (frames sent out of turn could land between its own): then false, so the
   * browser asks first. True when nothing is left held.
   */
  releaseNow(): boolean {
    const codes = new Set(this.held);
    if (this.inflight) codes.add(this.inflight.code);
    this.pending = 0;
    this.queue = [];
    if (!codes.size || this.gone) return true;
    const names = [...codes].map(keyName).join(", ");
    if (this.busy || this.elsewhere) {
      this.say(`${names} couldn't be let go as the tab closed: another step or tab has the unit. Stay, and press Release all when it is done, or ${names} on the unit.`, true);
      this.changed();
      return false;
    }
    const p = panelFor(this.conn);
    let stuck = false;
    for (const c of codes) {
      let sent = false;
      try {
        sent = p.keyUpAtOnce(c);
      } catch {
        sent = false;
      }
      if (!sent) {
        stuck = this.held.has(c) || stuck;
        continue;
      }
      this.held.delete(c);
      this.latched.delete(c);
      if (this.inflight?.kind === "down" && this.inflight.code === c) this.releasedInFlight.add(c);
    }
    this.say(stuck ? `${names} may still be held on the unit: press ${names} on the unit to let go.` : `The tab was closing: the page let go of ${names}.`, stuck);
    this.changed();
    return !stuck;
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
    const wasHeld = [...this.held, ...this.queue.filter((o) => o.kind === "down").map((o) => o.code), ...(onItsWay === null ? [] : [onItsWay])];
    // downs not yet sent never go; ups for every key held
    this.queue = this.queue.filter((o) => o.kind === "up");
    for (const c of wasHeld) {
      const latch = this.latched.delete(c);
      if ((this.held.has(c) || c === onItsWay) && !this.queue.some((o) => o.kind === "up" && o.code === c)) this.queue.push({ kind: "up", code: c, latch });
    }
    if (why && wasHeld.length) this.say(why);
    this.kick();
  }

  private enqueue(op: Op): boolean {
    if (this.queue.length >= QUEUE_MAX && op.kind === "down") {
      this.say(`${keyName(op.code)} wasn't sent: keys are coming faster than the unit answers.`, true);
      this.changed();
      return false;
    }
    this.queue.push(op);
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
      if (performance.now() - this.lastAnswer >= silent && (this.held.size || this.pending)) {
        const names = [...this.held].map(keyName).join(", ");
        this.dropDial("the unit stopped answering");
        this.letGoAll(null);
        this.say(
          `The unit hasn't answered for ${silent / 1000} s, so the page let go of ${names || "the dial"}. If the unit didn't hear it, press ${names || "STOP"} on the unit.`,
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
    const codes = new Set(this.held);
    if (this.inflight?.kind === "down") codes.add(this.inflight.code);
    const names = [...codes].map(keyName);
    this.queue = [];
    this.pending = 0;
    this.held.clear();
    this.latched.clear();
    if (names.length) {
      this.say(`The MIDI port went while ${names.join(", ")} ${names.length === 1 ? "was" : "were"} held: the unit may still hold ${names.length === 1 ? "it" : "them"}. Press ${names.join(", ")} on the unit to let go.`, true);
      orphanNote = this.note;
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
        this.checked = false;
        return;
      }
    } finally {
      this.running = false;
      this.sending = null;
      this.changed();
    }
  }

  private async locked<T>(fn: () => Promise<T>): Promise<T | "busy"> {
    if (this.busy) return "busy";
    return withUnitLock(fn);
  }

  private addLog(line: KeyLogLine): void {
    this.log = [line, ...this.log].slice(0, LOG_MAX);
  }

  private async send(op: Op): Promise<void> {
    const p = panelFor(this.conn);
    const name = keyName(op.code);
    if (op.kind === "up" && !this.held.has(op.code)) {
      this.swallow.delete(op.code); // its down never went out (or this key was let go already)
      return;
    }
    this.sending = op.kind === "down" ? name : `${name} (let go)`;
    this.inflight = { code: op.code, kind: op.kind };
    this.changed();
    const at = new Date();
    try {
      const r = await this.locked(async () => {
        if (op.kind === "down") {
          await p.ensure(p.loaded); // the writer once per connection; later, one peek to see it is still there
          // PLAY (PAUSE) plays a stopped unit and pauses a playing one: the run flag first, to know which to expect
          if (op.code === KEYS.PLAY) this.playFrom = await running(this.conn.unit);
          await p.keyDown(op.code);
        } else await p.keyUp(op.code);
      });
      if (r === "busy") {
        if (op.kind === "down") {
          this.latched.delete(op.code);
          this.skipNextUp(op.code);
          this.say(`Not sent: the unit is busy with another step or another tab of this page (a backup, a write or a flash).`, true);
        } else {
          this.say(`${name} couldn't be let go: the unit is busy with another step or tab. Press Release all when it is done, or ${name} on the unit.`, true);
        }
        return;
      }
      this.heard();
      if (op.kind === "down") {
        if (this.releasedInFlight.delete(op.code)) return; // let go at once (the tab closing) while on its way
        this.held.add(op.code);
        if (op.latch) this.addLog({ label: `${name} held`, at });
        this.arm();
        return;
      }
      this.held.delete(op.code);
      const line: KeyLogLine = { label: op.latch ? `${name} let go` : name, at };
      this.addLog(line);
      if (op.code === KEYS.PLAY || op.code === KEYS.STOP) await this.follow(op.code, line, op.code === KEYS.PLAY && this.playFrom === true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (op.kind === "down") {
        this.latched.delete(op.code);
        this.skipNextUp(op.code);
        this.say(`${name} was not sent: ${msg}`, true);
      } else {
        // the unit didn't take the up: nothing more the page can do but say so
        this.held.delete(op.code);
        this.latched.delete(op.code);
        // a note already saying why (the unit went silent) stays: it names the key too
        if (!this.note?.bad) this.say(`${name} may still be held on the unit: ${msg}. Press ${name} on the unit to let go.`, true);
      }
    } finally {
      this.sending = null;
      this.inflight = null;
      this.releasedInFlight.delete(op.code);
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
    this.heard();
    this.lastRead = run;
    const untested = pausing
      ? ""
      : code === KEYS.PLAY
        ? ` (code ${code} has started a stopped unit; a song from its top is untested)`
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
    this.sending = `dial ${up ? "INC" : "DEC"}`;
    this.inflight = { code, kind: "step" };
    this.changed();
    try {
      const r = await this.locked(async () => {
        if (!this.checked) await p.ensure(p.loaded);
        this.checked = true;
        await p.press(code);
      });
      if (r === "busy") {
        this.dropDial("another step or tab is using the unit");
        this.say(`The dial's steps were dropped: another step or tab is using the unit.`, true);
        return;
      }
      this.heard();
    } catch (e) {
      this.pending = 0;
      this.say(`The dial's steps were dropped: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      this.inflight = null;
    }
  }
}
