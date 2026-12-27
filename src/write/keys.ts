/**
 * Panel keys pressed the way a finger presses them, over the monitor's peek and poke alone (no writer, no call).
 * Port of jtx-remote `sr18_keys` (VirtualKeys); vectors/panel.json checks the frames byte for byte.
 *
 * The app takes pressed = raw rows (0x42EF34, written by the 1 ms scan interrupt) XOR idle bytes (0x42EF3C, written
 * once at boot: FF x 6, the footswitch state, 00), debounces it into the held bitmap (0x42EF44) and sends one key
 * event per change. Clearing a key's bit in its idle byte (byte = idle AND NOT (1 << column), row = (code-1) / 8,
 * column = (code-1) % 8) makes the firmware's own debounce give the real key-down with the held bit set; putting the
 * byte back gives the key-up 30 ms later. So MUTE held + DRUM toggles the drum mute (0x42EF00), as on the unit.
 *
 * Seen on a unit (23 Dec 2026): MUTE held (bitmap byte 5 = 80) and MUTE + DRUM (the drum mute toggled), every byte
 * put back. Every other key is untested through this path.
 *
 * The rules: the 8 idle bytes are peeked before the first key goes down and every byte is put back to that read
 * (never a hard-coded FF); a key row that does not read FF refuses (StuckKey); 20 ms after a flip and 50 ms after a
 * restore before the next change; keys in one row share its byte; every path puts every byte back; RECORD SETUP (9)
 * and anything not one of the 48 codes are refused; INC, DEC and the PAGE keys auto-repeat when held, so holding one
 * past 300 ms (or with keyDown) needs `repeat`, and while one is down nothing waits on a reply longer than
 * `QUICK_REPLY` (its pokes use that reply timeout where the driver has one, and `press` reads no held bitmap for it);
 * a key counts as held from just before its flip goes out until a restore of its row has been answered, so a flip or
 * restore whose reply was lost is put back again by `releaseAll`, never forgotten; only the idle bytes are poked,
 * never the bitmap or the reported state.
 */
import { later } from "jtx-panel-kit/core/timer";
import { KEYS, KEY_NAMES, REFUSED_KEYS } from "./stub";

export const RAW = 0x0042ef34;
export const IDLE = 0x0042ef3c;
export const BITMAP = 0x0042ef44;
export const REPORTED = 0x0042ef4c;
export const KEY_BLOCK = [RAW, 0x0042ef54] as const;
export const ROWS = 6;
export const IDLE_KEYS = 0xff;
export const MUTES = 0x0042ef00;
/** Seconds, as jtx-remote keeps them (the sim's clock is in seconds; the same sums give the same floats). */
export const FLIP_WAIT = 0.02;
export const RELEASE_WAIT = 0.05;
export const PRESS_HOLD = 0.03;
export const REPEAT_SAFE = 0.3;
export const REPEATS_AFTER = 0.4;
/** The reply timeout for the pokes of an auto-repeat key (a reply takes about 10 ms). */
export const QUICK_REPLY = 0.15;
export const AUTO_REPEAT: ReadonlySet<number> = new Set([KEYS.INC!, KEYS.DEC!, KEYS.PAGE_RIGHT!, KEYS.PAGE_LEFT!]);
export const VIRTUAL_TESTED: ReadonlySet<number> = new Set([KEYS.MUTE!, KEYS.DRUM!]);
export const LAYER_KEYS: ReadonlyMap<number, number> = new Map([
  [KEYS.DRUM!, 0],
  [KEYS.PERC!, 1],
  [KEYS.BASS!, 2],
]);

/** A key refused before anything was sent (jtx-remote `KeyRefused`). */
export class KeyRefused extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "KeyRefused";
  }
}

/** The idle bytes do not read as an untouched unit: `keys` look held by an earlier writer. */
export class StuckKey extends Error {
  constructor(
    msg: string,
    readonly keys: number[],
  ) {
    super(msg);
    this.name = "StuckKey";
  }
}

/** What the layer needs of the driver: `SR18` has it (and `replyTimeoutMs`, which an auto-repeat key's pokes lower). */
export interface KeyHost {
  peek(addr: number, length: number): Promise<Uint8Array>;
  poke(addr: number, data: ArrayLike<number>): Promise<void>;
  replyTimeoutMs?: number;
}

/** Seconds: `monotonic()` and `sleep(s)`. */
export interface KeyClock {
  monotonic(): number;
  sleep(seconds: number): Promise<void>;
}

export const realClock: KeyClock = {
  monotonic: () => performance.now() / 1000,
  sleep: (s) => new Promise<void>((r) => later(r, s * 1000)),
};

/** A clock on the simulator's: sleeping advances it. */
export function simClock(c: { t: number; advance(s: number): void }): KeyClock {
  return { monotonic: () => c.t, sleep: async (s) => c.advance(s) };
}

export function where(code: number): [number, number] {
  return [Math.floor((code - 1) / 8), (code - 1) % 8];
}

/** A key by name (any case) or code, checked as jtx-remote `sr18_keys.code_of` checks it. */
export function codeOf(key: string | number): number {
  let code: number | undefined;
  if (typeof key === "string") {
    const name = key.toUpperCase();
    code = Object.prototype.hasOwnProperty.call(KEYS, name) ? KEYS[name] : undefined;
    if (code === undefined) throw new KeyRefused(`no key '${key}' (the names are in KEYS)`);
  } else code = key;
  if (Number.isInteger(code) && REFUSED_KEYS.has(code)) throw new KeyRefused(`key code ${code} has frozen the unit; refused`);
  if (!Number.isInteger(code) || !KEY_NAMES.has(code)) {
    throw new KeyRefused(`key code ${String(code)} is not one of the panel's keys (1..48 in KEYS); refused`);
  }
  return code;
}

/** The codes whose idle bit reads cleared in an 8-byte idle read (rows 0-5). */
export function heldKeys(idle: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < 8; c++) if (!(((idle[r] as number) >> c) & 1)) out.push(r * 8 + c + 1);
  return out;
}

const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
const ms = (s: number) => (s * 1000).toFixed(0);

/** What a page must remember to put the idle bytes back later (a port that went with keys flipped). */
export interface Flipped {
  idle: number[];
  codes: number[];
}

export class VirtualKeys {
  /** The 8 idle bytes as read before the first key went down. */
  idle: Uint8Array | null = null;
  /** code -> when its flip went out (insertion order kept). */
  readonly held = new Map<number, number>();
  /** The page is closing: no byte is flipped any more (a keyDown on its way stops before its poke). */
  blocked = false;

  constructor(
    readonly d: KeyHost,
    readonly clock: KeyClock = realClock,
    readonly verify = true,
  ) {}

  /** Peek the 8 idle bytes; with nothing held, keep them and refuse a row that does not read FF. */
  async readIdle(): Promise<Uint8Array> {
    const got = Uint8Array.from(await this.d.peek(IDLE, 8));
    if (!this.held.size) {
      const stuck = heldKeys(got);
      if (stuck.length) {
        const names = stuck.map((c) => KEY_NAMES.get(c) ?? String(c)).join(", ");
        const one = stuck.length === 1;
        throw new StuckKey(
          `the idle bytes read ${hex(got)}: ${names} ${one ? "looks" : "look"} held by an earlier writer (the unit treats ` +
            `${one ? "it" : "them"} as held until restarted). Nothing was sent; \`clear_stuck()\` puts the boot value FF back.`,
          stuck,
        );
      }
      this.idle = got;
    }
    return got;
  }

  private rowByte(row: number, held: Iterable<number>): number {
    let b = (this.idle as Uint8Array)[row] as number;
    for (const c of held) {
      const [r, col] = where(c);
      if (r === row) b &= ~(1 << col) & 0xff;
    }
    return b;
  }

  private async put(row: number, held: Iterable<number>, quick = false): Promise<void> {
    const data = [this.rowByte(row, held)];
    const was = this.d.replyTimeoutMs;
    if (!quick || typeof was !== "number") return this.d.poke(IDLE + row, data);
    // an auto-repeat key: a lost reply must not hold it into its repeat
    this.d.replyTimeoutMs = Math.min(was, QUICK_REPLY * 1000);
    try {
      await this.d.poke(IDLE + row, data);
    } finally {
      this.d.replyTimeoutMs = was;
    }
  }

  /** The bytes a page would need to put back now: null when nothing is flipped. */
  flipped(): Flipped | null {
    if (!this.held.size || !this.idle) return null;
    return { idle: [...this.idle], codes: [...this.held.keys()] };
  }

  /** `verify` (default: the layer's) peeks the held bitmap after the wait. */
  async keyDown(key: string | number, repeat = false, verify: boolean | null = null): Promise<number> {
    const code = codeOf(key);
    if (AUTO_REPEAT.has(code) && !repeat) {
      throw new KeyRefused(
        `${KEY_NAMES.get(code)} auto-repeats when held about ${ms(REPEATS_AFTER)} ms: hold it with press(hold=...) up to ${ms(REPEAT_SAFE)} ms, or pass repeat=True`,
      );
    }
    if (this.held.has(code)) return code;
    if (!this.held.size) await this.readIdle();
    const [row, col] = where(code);
    if (this.blocked) throw new KeyRefused(`${KEY_NAMES.get(code)}: the page is closing; not sent`);
    const quick = AUTO_REPEAT.has(code);
    // counted as held before the poke goes out: if the flip lands but its reply is lost, and putting the row back
    // fails too, the key stays counted, so releaseAll (and a page letting go) puts it back later
    this.held.set(code, this.clock.monotonic());
    try {
      await this.put(row, this.held.keys(), quick);
    } catch (e) {
      // the poke may have landed (a lost reply): put the row back as it was, then report the first error
      await this.clock.sleep(FLIP_WAIT);
      try {
        await this.put(row, [...this.held.keys()].filter((c) => c !== code), quick);
        this.held.delete(code);
      } catch {
        // still counted as held: releaseAll tries again
      }
      await this.clock.sleep(RELEASE_WAIT);
      throw e;
    }
    await this.clock.sleep(FLIP_WAIT);
    if (verify ?? this.verify) {
      let seen: number;
      try {
        seen = (((await this.d.peek(BITMAP + row, 1))[0] as number) >> col) & 1;
      } catch (e) {
        await this.keyUp(code).catch(() => undefined);
        throw e;
      }
      if (!seen) {
        await this.keyUp(code);
        throw new Error(`${KEY_NAMES.get(code)}: the unit's held bitmap did not show the key after ${ms(FLIP_WAIT)} ms (its idle byte was put back)`);
      }
    }
    return code;
  }

  async keyUp(key: string | number): Promise<void> {
    const code = codeOf(key);
    if (!this.held.has(code)) return;
    const rest = [...this.held.keys()].filter((c) => c !== code);
    await this.put(where(code)[0], rest, AUTO_REPEAT.has(code)); // if it fails, the key stays counted as held
    this.held.delete(code);
    await this.clock.sleep(RELEASE_WAIT);
  }

  /** Every flipped byte put back, last-held first; every row tried, the first error thrown after. */
  async releaseAll(): Promise<void> {
    let first: unknown = null;
    const order = [...this.held.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
    for (const c of order) {
      try {
        await this.keyUp(c);
      } catch (e) {
        first ??= e;
      }
    }
    if (first !== null) throw first;
  }

  async press(key: string | number, hold = PRESS_HOLD, repeat = false): Promise<void> {
    const code = codeOf(key);
    if (AUTO_REPEAT.has(code) && hold > REPEAT_SAFE && !repeat) {
      throw new KeyRefused(
        `${KEY_NAMES.get(code)} held ${ms(hold)} ms would auto-repeat (from about ${ms(REPEATS_AFTER)} ms): at most ${ms(REPEAT_SAFE)} ms, or repeat=True`,
      );
    }
    if (this.held.has(code)) throw new KeyRefused(`${KEY_NAMES.get(code)} is held already`);
    // an auto-repeat key: no held-bitmap read while it is down (a lost reply would hold it a whole reply timeout)
    try {
      await this.keyDown(code, true, AUTO_REPEAT.has(code) ? false : null);
      if (hold > FLIP_WAIT) await this.clock.sleep(hold - FLIP_WAIT);
    } finally {
      try {
        await this.keyUp(code);
      } catch (e) {
        if (!this.held.has(code)) throw e;
        await this.keyUp(code); // once more at once (the driver has resynced); else releaseAll
      }
    }
  }

  /** Hold `keys` (in order) while `body` runs; every one let go after, whatever happens. */
  async holding<T>(keys: (string | number)[], body: () => Promise<T>, repeat = false): Promise<T> {
    const codes = keys.map(codeOf);
    for (const c of codes) {
      if (AUTO_REPEAT.has(c) && !repeat) throw new KeyRefused(`${KEY_NAMES.get(c)} auto-repeats when held: pass repeat=True to hold it`);
    }
    const mine: number[] = [];
    let out: T;
    let failed = false;
    let err: unknown = null;
    try {
      for (const c of codes) {
        if (!this.held.has(c)) {
          mine.push(c);
          await this.keyDown(c, true);
        }
      }
      out = await body();
    } catch (e) {
      failed = true;
      err = e;
    }
    let first: unknown = null;
    for (const c of mine.reverse()) {
      try {
        await this.keyUp(c);
      } catch (e) {
        first ??= e;
      }
    }
    if (failed) throw err;
    if (first !== null) throw first;
    return out!;
  }

  async chord(keys: (string | number)[], hold = PRESS_HOLD, repeat = false): Promise<void> {
    if (keys.length < 2) throw new KeyRefused("a chord is two keys or more: the held ones, then the one pressed");
    const codes = keys.map(codeOf);
    if (new Set(codes).size !== codes.length) throw new KeyRefused("a chord names each key once");
    await this.holding(codes.slice(0, -1), () => this.press(codes[codes.length - 1] as number, hold, repeat), repeat);
  }

  /** For a unit left with a key flipped: the boot value FF into each key row that reads otherwise. */
  async clearStuck(): Promise<number[]> {
    if (this.held.size) throw new KeyRefused("keys are held by this layer: release_all() first");
    const got = await this.d.peek(IDLE, 8);
    const stuck = heldKeys(got);
    for (let r = 0; r < ROWS; r++) {
      if (got[r] !== IDLE_KEYS) {
        await this.d.poke(IDLE + r, [IDLE_KEYS]);
        await this.clock.sleep(RELEASE_WAIT);
      }
    }
    return stuck;
  }

  /** After a port went with keys down: the idle bytes read first, and only those put back that don't read as they did. */
  async putBack(f: Flipped): Promise<void> {
    const got = await this.d.peek(IDLE, 8);
    const codes = f.codes.filter((c) => got[where(c)[0]] !== f.idle[where(c)[0]]);
    if (codes.length) await this.restoreFrom({ idle: f.idle, codes });
  }

  /** Put back bytes remembered from an earlier connection (`flipped()`), from that read: one poke per row. */
  async restoreFrom(f: Flipped): Promise<void> {
    const rows = [...new Set(f.codes.map((c) => where(c)[0]))].sort((a, b) => a - b);
    for (const r of rows) {
      await this.d.poke(IDLE + r, [f.idle[r] as number]);
      await this.clock.sleep(RELEASE_WAIT);
    }
  }

  /** For a page that is going: `code` counted as let go, and the one poke that does it, [address, byte]. Null: it isn't held. */
  letGoNow(code: number): [number, number] | null {
    if (!this.idle || !this.held.delete(code)) return null;
    const [row] = where(code);
    return [IDLE + row, this.rowByte(row, this.held.keys())];
  }

  /** The three layer mute bytes (drum, perc, bass). */
  async mutes(): Promise<Uint8Array> {
    return this.d.peek(MUTES, 3);
  }
}
