/**
 * The remote panel: port of jtx-remote `sr18_writer.Panel` (screen, running, press, key_down / key_up, chord). The
 * same frames in the same order, which vectors/panel.json checks byte for byte.
 *
 * - The screen is one 24-byte peek of the screen buffer; printable ASCII is kept, anything else shown as a space.
 *   Only its first 16 characters have been read on a unit: the layout past them is untested (claim `display.chars-past-16`).
 * - Running is one 1-byte peek of the run flag.
 * - A key goes through the app's idle key bytes (`keys.ts`, jtx-remote `sr18_keys`): its bit cleared, the firmware's
 *   own debounce makes the key-down with a real held bit, the byte put back makes the key-up. No writer, no call
 *   (until 23 Dec 2026 keys were posted as events through the writer's op 8, which gave no held bit). `load` and
 *   `ensure` are kept for the writer's other uses.
 *
 * Also here, for the page: `UnitPlaying`, the refusal of a read of the sound ROM while the unit plays (a playing
 * unit re-latches the flash bank, so a read would come back as whatever bank the music is using).
 */
import { FLASHWRITE, FW_CODE, OP_CALL, RUNNING, SCREEN, WriteError, loadWriter, op, running, type StubHost } from "./stub";
import { KeyRefused, VirtualKeys, codeOf, realClock, type KeyClock } from "./keys";
import { decodeDisplay, glassText, readDisplay, readDisplayRaw, type DisplayState } from "./display";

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
 * A key by name (any case, as in KEYS) or by code, checked: only the panel's own codes (1..48), RECORD SETUP (9)
 * refused. Throws WriteError before anything is sent.
 */
export function keyCode(key: string | number): number {
  try {
    return codeOf(key);
  } catch (e) {
    if (e instanceof KeyRefused) throw new WriteError(e.message);
    throw e;
  }
}

/** A KeyRefused from the key layer as the WriteError jtx-remote's Panel raises. */
async function asWriteError<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof KeyRefused) throw new WriteError(e.message);
    throw e;
  }
}

export class Panel {
  loaded = false;
  readonly keys: VirtualKeys;

  constructor(
    readonly d: StubHost,
    clock: KeyClock = realClock,
  ) {
    this.keys = new VirtualKeys(d, clock);
  }

  /** Poke the stub into RAM (jtx-remote `load_writer`): for the writer's other uses, not for keys. */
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

  async call(fn: number, a = 0, b = 0): Promise<number> {
    await this.ensure();
    return op(this.d, OP_CALL, fn, a, b, 5000);
  }

  /** The screen, as jtx-remote gives it (trailing spaces dropped). */
  async screen(): Promise<string> {
    return screenText(await this.d.peek(SCREEN, SCREEN_BYTES)).trimEnd();
  }

  running(): Promise<boolean> {
    return running(this.d);
  }

  /** The screen's fields, its indicators and the panel lights (jtx-remote `Panel.display`; three peeks). */
  display(): Promise<DisplayState> {
    return readDisplay(this.d);
  }

  /** A key's code, checked as every send of it is (jtx-remote `Panel.code_of`). Throws before anything is sent. */
  static codeOf(key: string | number): number {
    return keyCode(key);
  }

  /** Down, about 30 ms held, up, through the idle bytes. */
  async press(key: string | number): Promise<void> {
    const code = Panel.codeOf(key);
    await this.keys.press(code);
  }

  /** The key held (a real held bit) until `keyUp`. INC, DEC and the PAGE keys need `repeat`. */
  async keyDown(key: string | number, repeat = false): Promise<void> {
    const code = Panel.codeOf(key);
    await asWriteError(() => this.keys.keyDown(code, repeat));
  }

  /** Letting go of a key held with `keyDown` (its idle byte put back from the read). */
  async keyUp(key: string | number): Promise<void> {
    await this.keys.keyUp(Panel.codeOf(key));
  }

  /** Every key but the last held, the last pressed, the rest let go: `chord(["MUTE", "DRUM"])`. */
  async chord(keys: (string | number)[]): Promise<void> {
    const codes = keys.map((k) => Panel.codeOf(k));
    await asWriteError(() => this.keys.chord(codes));
  }

  releaseAll(): Promise<void> {
    return this.keys.releaseAll();
  }
}

/**
 * One poll of the panel, four peeks: the indicator words with the glass text (the screen as it is on the glass now,
 * 24 bytes unstripped, its fields at the firmware's offsets), the blink mask, the light states (`display.ts`: where
 * they live is read from the firmware, untested on a unit: claim `display.indicators`), then the run flag.
 */
export async function readPanel(d: StubHost): Promise<{ screen: string; running: boolean; display: DisplayState }> {
  const [a, b, c] = await readDisplayRaw(d);
  const run = await d.peek(RUNNING, 1);
  return { screen: glassText(a), running: run[0] !== 0, display: decodeDisplay(a, b, c) };
}

export const PLAYING = "The unit is playing. Press STOP (on the unit or in the Panel)";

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
