/**
 * The remote panel: port of jtx-remote `sr18_writer.Panel` (screen, running, press). The same frames in the same
 * order, which vectors/panel.json checks byte for byte.
 *
 * - The screen is one 24-byte peek of the screen buffer; printable ASCII is kept, anything else shown as a space.
 *   Only its first 16 characters have been read on a unit: the layout past them is untested.
 * - Running is one 1-byte peek of the run flag.
 * - A key is the stub's op 8 calling the firmware's key broadcast twice: key-down, then key-up, with the key's code.
 *   `keyDown` and `keyUp` send one half each (a held key). The stub is loaded first (Python's Panel loads it when
 *   made; here `load`, or the first key).
 *
 * Also here, for the page: `UnitPlaying`, the refusal of a read of the sound ROM while the unit plays (a playing
 * unit re-latches the flash bank, so a read would come back as whatever bank the music is using).
 */
import { BROADCAST, FLASHWRITE, FW_CODE, FW_PARAMS, KEYS, KEY_DOWN, KEY_NAMES, KEY_UP, OP_CALL, REFUSED_KEYS, RUNNING, SCREEN, WriteError, loadWriter, op, running, u32s, type StubHost } from "./stub";

export const SCREEN_BYTES = 24;

/** The screen buffer as text: printable ASCII kept, anything else a space (jtx-remote `Panel.screen`, unstripped). */
export function screenText(raw: ArrayLike<number>): string {
  let s = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i] as number;
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : " ";
  }
  return s;
}

/**
 * A key by name (any case, as in KEYS) or by code. Only the panel's own codes (1..48, the values of KEYS) are
 * taken: the stub passes a full 32-bit word, and how the firmware treats one past 48 (masked to a byte, 0x109 would
 * be RECORD SETUP) is not known. RECORD SETUP itself is refused in `press`.
 */
export function keyCode(key: string | number): number {
  if (typeof key === "number") {
    if (!KEY_NAMES.has(key)) throw new WriteError(`key code ${key} is not one of the panel's keys (1..48 in KEYS); refused`);
    return key;
  }
  const name = String(key).toUpperCase();
  const code = Object.prototype.hasOwnProperty.call(KEYS, name) ? KEYS[name] : undefined;
  if (code === undefined) throw new WriteError(`no key '${key}' (the names are in KEYS)`);
  return code;
}

export class Panel {
  loaded = false;

  constructor(readonly d: StubHost) {}

  /** Poke the stub into RAM (jtx-remote `load_writer`). */
  async load(): Promise<void> {
    await loadWriter(this.d);
    this.loaded = true;
  }

  /**
   * Load the stub unless it is loaded already; with `check`, peek its first 16 bytes back first and load it again
   * when they differ (the unit was switched off and on: calling a stub that is not there crashes it).
   */
  async ensure(check = false): Promise<void> {
    if (this.loaded && check) {
      const got = await this.d.peek(FW_CODE, 16);
      if (got.length !== 16 || got.some((b, i) => b !== FLASHWRITE[i])) this.loaded = false;
    }
    if (!this.loaded) await this.load();
  }

  call(fn: number, a = 0, b = 0): Promise<number> {
    return op(this.d, OP_CALL, fn, a, b, 5000);
  }

  /** The screen, as jtx-remote gives it (trailing spaces dropped). */
  async screen(): Promise<string> {
    return screenText(await this.d.peek(SCREEN, SCREEN_BYTES)).trimEnd();
  }

  running(): Promise<boolean> {
    return running(this.d);
  }

  /**
   * A key's code, checked as every send of it is: a name in KEYS or one of the panel's codes, RECORD SETUP refused
   * (jtx-remote `Panel.code_of`). Throws before anything is sent.
   */
  static codeOf(key: string | number): number {
    if (typeof key === "number" && REFUSED_KEYS.has(key)) throw new WriteError(`key code ${key} has frozen the unit; refused`);
    const code = keyCode(key);
    if (REFUSED_KEYS.has(code)) throw new WriteError(`key code ${code} has frozen the unit; refused`);
    return code;
  }

  /** Key-down then key-up; a refused key (RECORD SETUP) sends nothing. Loads the stub first if need be. */
  async press(key: string | number): Promise<void> {
    const code = Panel.codeOf(key);
    await this.ensure();
    await this.call(BROADCAST, KEY_DOWN, code);
    await this.call(BROADCAST, KEY_UP, code);
  }

  /**
   * The key's key-down alone: it stays held until `keyUp` (jtx-remote `Panel.key_down`). The same refusals as
   * `press`. A held key as a modifier is untested on a unit.
   */
  async keyDown(key: string | number): Promise<void> {
    const code = Panel.codeOf(key);
    await this.ensure();
    await this.call(BROADCAST, KEY_DOWN, code);
  }

  /** The key's key-up alone (jtx-remote `Panel.key_up`). The same refusals as `press`. */
  async keyUp(key: string | number): Promise<void> {
    const code = Panel.codeOf(key);
    await this.ensure();
    await this.call(BROADCAST, KEY_UP, code);
  }

  /**
   * The tab is closing: the key's key-up sent at once, the same two frames `keyUp` sends (the writer's parameters,
   * then the call), without waiting for replies (`SR18.pokeAndCallAtOnce`). Only once the writer is loaded, with the
   * same refusals. False when nothing could be sent.
   */
  keyUpAtOnce(key: string | number): boolean {
    const code = Panel.codeOf(key);
    const d = this.d as StubHost & { pokeAndCallAtOnce?: (addr: number, data: ArrayLike<number>, target: number) => boolean };
    if (!this.loaded || typeof d.pokeAndCallAtOnce !== "function") return false;
    return d.pokeAndCallAtOnce(FW_PARAMS, u32s(OP_CALL, BROADCAST, KEY_UP, code), FW_CODE);
  }
}

/** One poll of the panel: the screen (24 bytes, unstripped) and the run flag, one peek each. */
export async function readPanel(d: StubHost): Promise<{ screen: string; running: boolean }> {
  const raw = await d.peek(SCREEN, SCREEN_BYTES);
  const run = await d.peek(RUNNING, 1);
  return { screen: screenText(raw), running: run[0] !== 0 };
}

export const PLAYING = "The unit is playing. Press STOP (on the unit or in Remote panel)";

/** A sound-ROM read refused because the unit is playing. */
export class UnitPlaying extends Error {
  constructor() {
    super(PLAYING);
    this.name = "UnitPlaying";
  }
}

/** Throw UnitPlaying when the unit is playing (one 1-byte peek). */
export async function refuseIfPlaying(d: StubHost): Promise<void> {
  if (await running(d)) throw new UnitPlaying();
}

/** How often, at most, a live read checks the run flag between its reads (`checkedReader`). */
export const PLAYING_CHECK_MS = 1000;

/**
 * A sound-ROM read that refuses a playing unit: the run flag is checked before `fn`, and again after it (a unit
 * started meanwhile gave the wrong bytes, so they are not used); a failure of `fn` while the unit plays is reported
 * as UnitPlaying (a re-latched bank reads as audio, and what is parsed from it fails in odd ways).
 */
export async function whileStopped<T>(d: StubHost, fn: () => Promise<T>): Promise<T> {
  await refuseIfPlaying(d);
  let out: T;
  try {
    out = await fn();
  } catch (e) {
    if (!(e instanceof UnitPlaying) && (await running(d).catch(() => false))) throw new UnitPlaying();
    throw e;
  }
  await refuseIfPlaying(d);
  return out;
}

/**
 * `read` with the run flag checked before a read when the last check is `everyMs` old or more, so a long live read
 * stops soon after the unit starts playing instead of reading audio for minutes.
 */
export function checkedReader<A extends unknown[], R>(
  d: StubHost,
  read: (...a: A) => Promise<R>,
  everyMs = PLAYING_CHECK_MS,
  now: () => number = () => performance.now(),
): (...a: A) => Promise<R> {
  let last = -Infinity;
  return async (...a: A) => {
    if (now() - last >= everyMs) {
      await refuseIfPlaying(d);
      last = now();
    }
    return read(...a);
  };
}
