/**
 * The panel's keys, pads and dial: the kit's held keys, latch and wheel (core/keys), with the SR-18's own way to press
 * a key under them (src/write/keys.ts: the app's idle key bytes, so the unit sees a real held key).
 *
 * What is the device's here:
 * - INC, DEC and the PAGE keys repeat by themselves when held, so from the page they are always one short press; the
 *   dial's steps are such presses too.
 * - RECORD SETUP is never sent, and the key layer refuses it again. Only `LATCHABLE` keys can be held by the latch.
 * - PLAY (PAUSE): the run flag is read just before, since on a playing unit it pauses; after PLAY and STOP the page
 *   reads the panel once more and says whether the unit followed (`recent`).
 * - A key the unit's idle bytes already hold (left by another program): nothing is sent, and `letGoStuck` puts them back.
 * - A dial step whose answers were lost may leave INC or DEC held, and the kit doesn't know of it: it is put back before
 *   anything else of any job, and a job for it alone goes out as soon as the unit answers (`loose`).
 * - Closing the tab: every byte put back at once, a dial step's too, and nothing is flipped any more by what was on its
 *   way. A port that goes with keys held: `takeFlipped` gives what the next connection must put back first.
 */
import { Keys, type KeySender, keyRules } from "jtx-panel-kit/core/keys";
import { type Exchange, NoAnswer } from "jtx-panel-kit/core/session";
import { later } from "jtx-panel-kit/core/timer";
import { isTested } from "../claims";
import type { Unit } from "../unit";
import { AUTO_REPEAT, type Flipped, StuckKey, VirtualKeys } from "../write/keys";
import { readPanel } from "../write/panel";
import { KEYS, TESTED_KEYS, running } from "../write/stub";
import type { SR18 } from "../core/monitor";
import { DIAL_KEYS, DIAL_MAX_PENDING, KEYS_ON_PANEL, LATCHABLE, keyName } from "./layout";

export const REFUSED: Readonly<Record<string, string>> = Object.fromEntries(KEYS_ON_PANEL.flatMap((k) => (k.refused ? [[String(k.code), k.refused]] : [])));
export const RULES = keyRules({
  refused: REFUSED,
  latchable: [...LATCHABLE],
  wheel: { ...DIAL_KEYS, most: DIAL_MAX_PENDING },
  stop: KEYS.STOP as number,
});
/** How long after PLAY or STOP the page reads the run flag to see whether the unit followed. */
export const FOLLOW_MS = 400;
const RECENT_MAX = 8;
const INSIST = 10, INSIST_MS = 200;

export type PanelRead = Awaited<ReturnType<typeof readPanel>>;
/** A key that was sent, for the list of the last ones. */
export interface Pressed {
  label: string;
  at: Date;
  note?: string;
  bad?: boolean;
}

export class PanelKeys extends Keys {
  readonly layer: VirtualKeys;
  /** The last keys sent, newest first. */
  recent: Pressed[] = [];
  /** Keys that another program left held in the unit's idle bytes, or null. */
  stuck: readonly number[] | null = null;
  private playedFrom: boolean | null = null;
  private following: (() => void) | null = null;
  private insisting: (() => void) | null = null;
  /** the key whose up is being sent just now */
  private goingUp: number | null = null;
  private readonly off: () => void;

  constructor(
    private readonly unit: Unit,
    /** a panel read made after PLAY or STOP, for the screen */
    private readonly seen: (r: PanelRead) => void = () => undefined,
    private readonly followMs = FOLLOW_MS,
  ) {
    const layer = new VirtualKeys(unit.driver);
    const sender: KeySender = {
      down: (x, code) => this.within(x, code, async (d) => {
        if (code === KEYS.PLAY) this.playedFrom = await running(d);
        if (AUTO_REPEAT.has(code)) await layer.press(code);
        else await layer.keyDown(code);
        this.remember(code);
      }),
      up: (x, code) => {
        this.goingUp = code;
        return this.within(x, code, async () => {
          if (!layer.held.has(code)) return;
          await layer.keyUp(code);
          if (code === KEYS.PLAY || code === KEYS.STOP) this.follow(code);
        }).finally(() => (this.goingUp = null));
      },
      step: (x, code) => this.within(x, code, () => layer.press(code)),
      upAtOnce: (code) => this.letGoNow(code),
      name: keyName,
    };
    super(unit.session, sender, RULES);
    this.layer = layer;
    unit.first = async () => {
      for (const c of this.loose) if (c !== this.goingUp) await layer.keyUp(c);
    };
    let phase = unit.session.status.phase;
    this.off = unit.session.subscribe((s) => {
      if (s.phase === "ready" && s.phase !== phase) this.tidy();
      phase = s.phase;
    });
  }

  /** Keys whose bytes are flipped in the unit though nobody holds them: the kit has no up to send for them, or has it still to send. */
  private get loose(): number[] {
    const { down, latched } = this.state();
    return [...this.layer.held.keys()].filter((c) => !down.has(c) && !latched.has(c));
  }
  /** A job that does nothing but what every job does first. */
  private tidy(): void {
    if (this.loose.length) void this.unit.run(async () => undefined).catch(() => undefined);
  }

  /** What the key layer could not put back is still held, whatever went wrong: the kit then sends the up again. */
  private async within(x: Exchange, code: number, fn: (d: SR18) => Promise<void>): Promise<void> {
    try {
      await this.unit.on(x, fn);
    } catch (e) {
      if (e instanceof StuckKey) {
        this.stuck = e.keys;
        const who = e.keys.map(keyName).join(", ");
        throw new Error(`the unit's key bytes say that ${who} ${e.keys.length === 1 ? "is" : "are"} held already, left so by another program. "Let go of everything" puts that right.`);
      }
      if (!this.loose.length && !this.layer.held.has(code)) throw e;
      if (this.unit.session.status.phase === "ready") this.tidy();
      else this.insist();
      if (!this.layer.held.has(code)) throw e;
      throw e instanceof NoAnswer ? e : new NoAnswer();
    }
  }

  /** The unit may still hold a key, and didn't answer: it is asked again soon, and not only when the panel is next read, since INC and DEC
   *  repeat while they are held. Its answer brings the up (core/keys). */
  private insist(times = INSIST) {
    this.insisting?.();
    this.insisting = later(() => {
      this.insisting = null;
      if (!this.layer.held.size || this.unit.session.status.phase !== "silent") return;
      void this.unit.ask().then((a) => void (!a && times > 1 && this.insist(times - 1)), () => undefined);
    }, INSIST_MS);
  }

  // ---- a tab that is closing
  /** A key pressed on the page: it didn't close after all. */
  override down(code: number, o?: { latch?: boolean }): void {
    this.layer.blocked = false;
    super.down(code, o);
  }
  override turn(n: number, id?: string): void {
    this.layer.blocked = false;
    super.turn(n, id);
  }
  private letGoNow(code: number): boolean {
    this.layer.blocked = true;
    const { held } = this.layer, since = held.get(code), poke = this.layer.letGoNow(code);
    if (!poke) return true;
    if (this.unit.driver.pokesAtOnce([poke])) return true;
    held.set(code, since ?? 0);
    return false;
  }
  override releaseAtOnce(): boolean {
    this.layer.blocked = true;
    let ok = super.releaseAtOnce();
    for (const c of [...this.layer.held.keys()]) ok = this.letGoNow(c) && ok; // a dial step under way
    return ok;
  }
  /** The port went: the bytes that were left flipped in the unit, forgotten here. Null: none. */
  takeFlipped(): Flipped | null {
    const f = this.layer.flipped();
    this.layer.held.clear();
    return f;
  }
  /** The unit was switched off and on: it holds nothing. */
  override forget(): void {
    this.layer.held.clear();
    this.stuck = null;
    super.forget();
  }
  override dispose(): void {
    this.off();
    this.unit.first = null;
    this.following?.();
    this.insisting?.();
    super.dispose();
  }

  override releaseAll(why: string | null = null): void {
    super.releaseAll(why);
    this.tidy();
  }
  /** "Let go of everything": every key held from here, and what another program left held. */
  async letGoOfEverything(): Promise<void> {
    this.releaseAll(null);
    if (!this.stuck) return;
    await this.unit.run(() => this.layer.clearStuck());
    this.stuck = null;
  }

  // ---- what was sent, and whether the unit followed
  private remember(code: number) {
    const held = this.state().latched.has(code);
    this.recent = [{ label: held ? `${keyName(code)} held` : keyName(code), at: new Date() }, ...this.recent].slice(0, RECENT_MAX);
  }
  /**
   * PLAY (19) on a playing unit pauses it (seen on a unit), and it has started a stopped pattern and continued a stopped
   * song; from a song's top it is untested, as is STOP (20), and their notes say so.
   */
  private follow(code: number) {
    const line = this.recent[0], pausing = code === KEYS.PLAY && this.playedFrom === true;
    this.following?.();
    this.following = later(() => {
      this.following = null;
      void this.unit.run(readPanel).then((r) => {
        const want = code === KEYS.PLAY && !pausing;
        const untested = pausing ? "" : code === KEYS.PLAY ? (isTested("play.song-from-top") ? "" : ` (code ${code} has started a stopped unit; a song from its top is untested)`) : TESTED_KEYS.has(code) ? "" : ` (code ${code}, untested)`;
        if (line) {
          const ok = r.running === want;
          this.recent = this.recent.map((l) => l !== line ? l : { ...l, bad: !ok, note: ok ? (want ? "the unit is playing" : pausing ? "the unit paused" : "the unit stopped") : want ? `the unit is not playing${untested}` : `the unit is still playing${untested}` });
        }
        this.seen(r);
      }, () => undefined);
    }, this.followMs);
  }
}
