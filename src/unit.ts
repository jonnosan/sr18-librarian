/**
 * The unit over one connection: the kit's Session, and the SR-18 driver inside its jobs. Everything the page asks the
 * unit goes through `run` (a short job, in its turn) or `job` (a long one, with the unit to itself: controls refused,
 * reading paused, the computer kept awake, a question before the tab closes).
 *
 * - Nothing goes out but a ping until the unit has answered it, and nothing at all to one that answered as a build
 *   this page doesn't know, or with an error.
 * - The first job after an answer first does what the page always does then (`greet`): it puts back the key bytes that
 *   were left flipped when a port went, and reads the product byte.
 * - A port that goes, or comes back, in the middle of a job ends that job.
 */
import type { Port } from "jtx-panel-kit/core/port";
import { type Exchange, NoAnswer, PortBack, Refused, type RunOptions, Session } from "jtx-panel-kit/core/session";
import { buildOf, type Build, type Found } from "./core/builds";
import { SessionLine } from "./core/line";
import { NOT_ANSWERED, SR18, type PingState } from "./core/monitor";
import { ERROR, PING, REPLY, frame, parse } from "./core/wire";

/** What a ping brought back. */
export type Answer = Exclude<PingState, { state: "silent" }>;
/** How long an answer may take (ms), as jtx-remote's. */
export const REPLY_MS = 1000;
export const UNKNOWN_BUILD = "the unit runs a firmware this page doesn't know, so it is sent nothing but the question who it is";
export const ANSWERS_ERROR = "the unit answers with an error: switch it off and on";

/** An ERROR that names another request is a late one, and says nothing of this ping. */
export function pingAnswer(m: Uint8Array): Answer | undefined {
  const p = parse(m);
  if (p?.op === ERROR) return p.payload.length === 0 || p.payload[0] === PING ? { state: "error", op: p.payload[0] ?? null } : undefined;
  if (p?.op !== (PING | REPLY)) return undefined;
  const [ver, sig] = p.payload;
  return ver === undefined || sig === undefined ? { state: "error", op: null } : { state: "ok", ver, sig };
}

export interface UnitOptions {
  /** codes that are never sent, and why */
  refused?: ReadonlyMap<number, string>;
  /** the ping was answered (or its answer is gone: null) */
  heard?(a: Answer | null): void;
  /** `found` is known now */
  known?(): void;
  /** the first job after an answer does this first; never throws but when the connection ends */
  greet?(d: SR18): Promise<void>;
}

export class Unit {
  readonly session: Session<Answer>;
  readonly driver: SR18;
  /** which product, once read on this connection */
  found: Found | null = null;
  private readonly line: SessionLine<Answer>;
  private greeted = false;
  /** what every job does first, whatever it is for (panel/keys.ts: a key that a step left held). Sends nothing as a rule */
  first: ((d: SR18) => Promise<void>) | null = null;

  constructor(port: Port, private readonly o: UnitOptions = {}) {
    this.session = new Session<Answer>(port, { message: Uint8Array.from(frame(PING)), match: pingAnswer }, REPLY_MS, undefined, {
      ...(o.refused ? { refused: o.refused } : {}),
      heard: (a) => {
        this.driver.heard(a);
        if (!a || !buildOf(a)) (this.found = null), (this.greeted = false);
        o.heard?.(a);
      },
    });
    this.line = new SessionLine(this.session);
    this.driver = new SR18(this.line, { replyTimeoutMs: REPLY_MS, requireAnswer: true });
  }

  /** The firmware that answered last, or null: none did, or one this page doesn't know. */
  get build(): Build | null {
    return buildOf(this.session.answer);
  }
  /** Why the unit is sent nothing although it answers, or null. */
  get strange(): string | null {
    const a = this.session.answer;
    return !a || buildOf(a) ? null : a.state === "error" ? ANSWERS_ERROR : UNKNOWN_BUILD;
  }

  /** Inside a job of the session that gave `x`. */
  on<T>(x: Exchange, fn: (d: SR18) => Promise<T>): Promise<T> {
    return this.line.during(x, async () => {
      if (this.strange) throw new Refused(this.strange);
      if (!this.greeted) {
        this.greeted = true;
        try {
          await this.greet();
        } catch (e) {
          this.greeted = false;
          throw e;
        }
      }
      try {
        await this.first?.(this.driver);
        return await fn(this.driver);
      } catch (e) {
        // the port went between two of the driver's questions, and it refused the next one for want of an answer
        const { phase } = this.session.status;
        throw e instanceof Error && e.message === NOT_ANSWERED && (phase === "unplugged" || phase === "closed") ? new NoAnswer() : e;
      }
    });
  }
  private async greet() {
    await this.o.greet?.(this.driver);
    try {
      this.found = { ok: true, id: await this.driver.identify() };
    } catch (e) {
      if (e instanceof NoAnswer) throw e; // the port went
      this.found = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    this.o.known?.();
  }

  /** A short job, in its turn. With a `key`, undefined when a newer job with that key took its place. */
  run<T>(fn: (d: SR18) => Promise<T>, o?: RunOptions): Promise<T> {
    return this.session.run((x) => this.on(x, fn), o) as Promise<T>;
  }
  /** A long job: `why` says it in words ("backing up the sound ROM"). Rejects with `Refused` while anything else has the unit. */
  job<T>(why: string, fn: (d: SR18) => Promise<T>): Promise<T> {
    return this.session.job(why, (x) => this.on(x, fn));
  }
  /** A long job that sends nothing: the page listens. Also to a unit that answers nothing, without a ping (stock firmware sends SEND OUT MIDI too). */
  async listenJob<T>(why: string, fn: (port: Port) => Promise<T>): Promise<T> {
    const { busy, port, status } = this.session, other = busy.why;
    if (status.phase === "ready") return this.session.job(why, () => fn(port)); // keys that were held are let go of first
    if (status.phase === "unplugged" || status.phase === "closed") throw new NoAnswer();
    if (other) throw new Refused(other);
    const end = busy.begin(why, { job: true, all: true });
    try {
      await this.session.idle();
      return await fn(port);
    } finally {
      end();
    }
  }
  /** Who is there now: one question, now. */
  async ask(): Promise<Answer | null> {
    await this.session.run(async () => undefined).catch((e: unknown) => {
      if (!(e instanceof NoAnswer)) throw e;
    });
    return this.session.status.phase === "ready" ? this.session.answer : null;
  }
}

/** An error in words for the page: what a job says when it ended that way. */
export function errorText(e: unknown): string {
  if (e instanceof PortBack) return "The MIDI connection was broken for a moment.";
  if (e instanceof NoAnswer) return "The MIDI port is gone, or the unit stopped answering.";
  if (e instanceof Refused) return `Not now: ${e.why}.`;
  return e instanceof Error ? e.message : String(e);
}
