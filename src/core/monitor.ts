/**
 * The SR-18 on our V2.07 firmware, over a Port: ping, peek, poke, call, and reading the banked NOR.
 *
 * Port of jtx-remote `jtxremote/devices/sr18.py` (class SR18), async. The bytes on the wire are the Python's; the
 * parity vectors (vectors/monitor.json) replay its transcripts against this class. Added here, on top of the Python:
 *
 * - one request at a time: every public method has the line to itself (line.ts), and in the page every request is part
 *   of a job of the kit's Session, so two parts of the page can never take each other's replies;
 * - transport limits: a poke must land inside the allow-list (the bank latch, our stub and its parameters, the
 *   staging gap, the Setup's per-layer bytes, the 8 idle key bytes); at most 6 data pokes between two calls (pokes
 *   of the stub's own code, of the latch and of the idle key bytes do not count, as in jtx-remote's simulator); the Blackfin core MMRs are refused for peeks too
 *   (as the Python does), since touching them halts the unit;
 * - a late reply is never taken for the next request (as jtx-remote's, since 3f1a625): after any timeout (or an abort
 *   while waiting) the next request first sends one ping and reads past everything before that ping's reply, and a
 *   peek or poke reply for another address is a stray, skipped and counted; nothing is sent again by itself;
 * - the app's loaded data block (`APP_DATA` and its mirror: live menu jump tables, where the old stub froze the unit)
 *   is refused for pokes always, whatever `guard` says: defence in depth on top of the allow-list.
 */
import type { Line } from "./line";
import {
  CALL,
  ERROR,
  MON_MAX_PEEK,
  MON_MAX_POKE,
  PEEK,
  PING,
  PING_TIMEOUT_MS,
  POKE,
  REPLY,
  frame,
  fromNibbles,
  fromV7,
  nibbles,
  headerOf,
  parse,
  v7,
  type Bytes,
  type Product,
} from "./wire";
import { IDLE } from "../write/keys";
import { APP_DATA, APP_DATA_MIRROR, FLASHWRITE, FLASHWRITE_V2, FW_CODE, FW_CODE_V2, FW_PARAMS, FW_PARAMS_END, RUN, STAGING_HI, STAGING_LO, inAppData } from "../write/stub";

export const FLASH_WINDOW = 0x20000000; // the 1 MB mapped NOR window
export const FLASH_BANK_LATCH = 0x20100000; // write (bank << 8) here to select the visible 1 MB bank
export const FLASH_BANK_BYTES = 0x100000;
export const FLASH_NUM_BANKS = 0x20;
export const CORE_MMR_LO = 0xffe00000;
export const SETUP_BASE = 0x0042ee90;
export const LAYERS = { drums: 0, perc: 1, bass: 2 } as const;
export type Layer = keyof typeof LAYERS;
export const SAVE_SETUP = 0x0000f67a;

/**
 * Which product the app runs as. At start-up the 1.02 app (and so V2.07) stores one byte here (code at 0x023BC) and
 * forks on it in about sixteen places: 0 gives "Alesis"/"SR18", non-zero "Akai"/"XR20". The XR20 is the same LD32
 * board and very likely runs the same image (unconfirmed). From the firmware; untested on a unit. jtx-remote
 * `PRODUCT_BYTE`. Read with one plain peek (peeks have no allow-list here, only the core-MMR refusal).
 */
export const PRODUCT_BYTE = 0x0042ebe4;
export const PRODUCTS: Record<Product, string> = { sr18: "Alesis SR-18", xr20: "Akai XR20" };
export const HEADER_NAMES: Record<Product, string> = { sr18: "SR-18", xr20: "XR20" };

/** [key, name] for the product byte: 0 sr18, 1 xr20, else [null, "unknown (byte N)"] (jtx-remote `product_of`). */
export function productOf(byte: number): [Product | null, string] {
  if (byte === 0) return ["sr18", PRODUCTS.sr18];
  if (byte === 1) return ["xr20", PRODUCTS.xr20];
  return [null, `unknown (byte ${byte})`];
}

/** What `identify` found (jtx-remote `SR18.identify`'s dict). */
export interface Identity {
  byte: number;
  key: Product | null;
  product: string;
  /** The header the peek reply came with. */
  header: Product | null;
  /** A sentence when the byte and the header disagree; reported, never refused. */
  warning: string | null;
}

export function channelAddr(layer: Layer): number {
  if (!Object.hasOwn(LAYERS, layer)) throw new SR18Error(`layer is one of ${Object.keys(LAYERS).join(", ")}`);
  return SETUP_BASE + 0x14 + LAYERS[layer] * 16;
}

/** A layer's receive channel: 0 is OMNI, 1-16 a channel (jtx-remote `SR18.set_channel`'s range). */
export const CHANNEL_MAX = 16;

/** Where a poke may land. Anything else is refused before a byte is sent. */
export const POKE_ALLOWED: ReadonlyArray<readonly [number, number, string]> = [
  [FLASH_BANK_LATCH, FLASH_BANK_LATCH + 2, "the NOR bank latch"],
  [FW_CODE, FW_PARAMS_END, "the RAM stub and its parameters"], // inside the staging gap since the relocation
  [STAGING_LO, STAGING_HI, "the staging gap"],
  [channelAddr("drums"), channelAddr("bass") + 16, "the Setup's layer bytes"],
  // keys (src/write/keys.ts): exactly the 8 idle key bytes 0x42EF3C-0x42EF43, nothing else of the app's .bss
  [IDLE, IDLE + 8, "the idle key bytes"],
];

export class SR18Error extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SR18Error";
  }
}

/** The monitor answered with an ERROR reply: V2.07 heard us and refused. `op` is the op it names, or null. */
export class MonitorRefused extends SR18Error {
  constructor(
    msg: string,
    readonly op: number | null,
  ) {
    super(msg);
    this.name = "MonitorRefused";
  }
}

/** This page refused a request before sending it (outside the allow-list, the core MMRs, too many pokes). */
export class TransportRefused extends SR18Error {
  constructor(msg: string) {
    super(msg);
    this.name = "TransportRefused";
  }
}

export type PingState =
  | { state: "ok"; ver: number; sig: number }
  | { state: "error"; op: number | null }
  | { state: "silent" };

export interface SR18Options {
  /** How long to wait for each reply (ms); the Python's reply_timeout is 1 s. */
  replyTimeoutMs?: number;
  /** Enforce the allow-list and the 6-poke rule (default true). Off only for tests that replay the Python. */
  guard?: boolean;
  /**
   * Send nothing but a ping until a ping has answered as V2.07 (`answered`): a unit just connected or reconnected may
   * not be ours, or not be an SR-18 at all. Default false (the tests over a simulated unit alone).
   */
  requireAnswer?: boolean;
}

/** What a request says when `requireAnswer` holds it back. */
export const NOT_ANSWERED =
  "The unit hasn't answered as V2.07 since it was connected, so the page sends it nothing but a question.";

function hex(n: number): string {
  return "0x" + n.toString(16).padStart(8, "0");
}

function refuseCoreMmr(addr: number, length: number, what: string): void {
  if (addr + Math.max(length, 1) > CORE_MMR_LO) {
    throw new TransportRefused(
      `${what} ${hex(addr)} (+${length}) hits the Blackfin core MMRs (>= 0xffe00000): a core-MMR access faults ` +
        `and wedges the unit (power-cycle). Refused.`,
    );
  }
}

export class SR18 {
  replyTimeoutMs: number;
  readonly guard: boolean;
  readonly requireAnswer: boolean;
  /** The last ping answered as V2.07 (ok). With `requireAnswer`, nothing but a ping is sent until it has. */
  answered = false;
  /**
   * A reply missed its timeout and may still arrive (a call reply carries no address): the next request first sends
   * one ping and reads past everything before that ping's reply (`resync`).
   */
  stale = false;
  /** Replies skipped: late ones read past, and peek or poke replies for another address. */
  strays = 0;
  /** Data pokes since the last call (the stub's own code and the latch excluded). */
  pokesSinceCall = 0;
  /** The header of the last reply taken ("sr18" / "xr20"). */
  lastHeader: Product | null = null;

  constructor(
    readonly line: Line,
    opts: SR18Options = {},
  ) {
    this.replyTimeoutMs = opts.replyTimeoutMs ?? 1000;
    this.guard = opts.guard ?? true;
    this.requireAnswer = opts.requireAnswer ?? false;
  }

  /** Run `fn` with the unit to itself: the next request waits until this one is done. */
  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.line.exclusive(fn);
  }

  /** `exclusive`, for any request but a ping: held back (`NOT_ANSWERED`) until a ping has answered, if so asked. */
  private request<T>(fn: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      if (this.requireAnswer && !this.answered) throw new TransportRefused(NOT_ANSWERED);
      return fn();
    });
  }

  // -- transport
  /**
   * Send one request and wait: the payload of the first reply to it (that `match`es, if given: another is a stray,
   * skipped and counted) within the timeout, else null, and the driver is stale until a ping is answered. An ERROR
   * reply throws MonitorRefused; with `errors` false only one naming the request's own op does (others are late:
   * strays). jtx-remote `SR18._await`.
   */
  private async ask(
    op: number,
    payload: ArrayLike<number> = [],
    match?: (payload: number[]) => boolean,
    timeoutMs = this.replyTimeoutMs,
    errors = true,
  ): Promise<number[] | null> {
    type Got = { payload: number[] } | { refused: number | null };
    let got: Got | null;
    try {
      got = await this.line.ask<Got>(
        Uint8Array.from(frame(op, payload)),
        (m) => {
          const p = parse(m);
          if (p === null) return undefined;
          if (p.op === ERROR) {
            const refused = p.payload.length ? (p.payload[0] as number) : null;
            if (errors || refused === op) return { refused };
            this.strays++;
            return undefined;
          }
          if (p.op === (op | REPLY)) {
            if (match && !match(p.payload)) {
              this.strays++;
              return undefined;
            }
            this.lastHeader = headerOf(m);
            return { payload: p.payload };
          }
          if (p.op & REPLY) this.strays++; // a reply to something else (an echoed request isn't counted)
          return undefined;
        },
        timeoutMs,
      );
    } catch (e) {
      this.stale = true; // what was asked may still be answered
      throw e;
    }
    if (got === null) {
      this.stale = true;
      return null;
    }
    if ("refused" in got) {
      throw new MonitorRefused(`monitor error for op 0x${op.toString(16)} (refused op ${got.refused === null ? "?" : got.refused})`, got.refused);
    }
    return got.payload;
  }

  /** After a timeout: one ping, and everything before its reply read past (never a request sent again). */
  private async resync(): Promise<void> {
    if (!this.stale) return;
    let p: number[] | null;
    try {
      p = await this.ask(PING, [], undefined, undefined, false);
    } catch (e) {
      if (!(e instanceof MonitorRefused)) throw e;
      p = []; // it named our ping: in step again
    }
    if (p === null) {
      this.answered = false;
      throw new SR18Error("the unit did not answer the ping sent after a timeout (power-cycle it?); nothing more was sent");
    }
    this.stale = false;
  }

  /** The session has asked the unit who it is, and this is what it said (null: it is gone, or was never asked). */
  heard(answer: PingState | null): void {
    this.answered = answer?.state === "ok";
    this.stale = answer === null;
  }

  // -- the monitor
  /**
   * One ping, three ways: ok (the V2.07 monitor answered: version and signature), error (an ERROR reply came back,
   * or a reply too short to read), silent (nothing within the timeout: a stock unit, the wrong port, a cable).
   */
  pingState(timeoutMs: number = PING_TIMEOUT_MS): Promise<PingState> {
    return this.exclusive(async () => {
      let p: number[] | null;
      this.answered = false;
      try {
        // after a timeout an ERROR for another op is a late one: read past
        p = await this.ask(PING, [], undefined, timeoutMs, !this.stale);
      } catch (e) {
        if (e instanceof MonitorRefused) {
          this.stale = false;
          return { state: "error", op: e.op };
        }
        throw e;
      }
      if (p === null) return { state: "silent" };
      this.stale = false;
      if (p.length < 2) return { state: "error", op: null };
      this.answered = true;
      return { state: "ok", ver: p[0] as number, sig: p[1] as number };
    });
  }

  /** [version, signature] from a ping, or null (an error reply and silence both; `pingState` tells them apart). */
  async version(timeoutMs: number = PING_TIMEOUT_MS): Promise<[number, number] | null> {
    const s = await this.pingState(timeoutMs);
    return s.state === "ok" ? [s.ver, s.sig] : null;
  }

  peek(addr: number, length: number): Promise<Bytes> {
    return this.request(() => this.peekNow(addr, length));
  }

  /**
   * Which product the unit runs as: one read-only peek of `PRODUCT_BYTE`, and the header its reply carried. A byte
   * and a header that disagree give a warning, never a refusal; an XR20 is allowed everything, untested.
   */
  identify(): Promise<Identity> {
    return this.request(async () => {
      const b = (await this.peekNow(PRODUCT_BYTE, 1))[0] as number;
      const [key, product] = productOf(b);
      const header = this.lastHeader;
      let warning: string | null = null;
      // V2.07's monitor as built replies with the SR-18 header on both products: an XR20 answering with it is
      // expected, so only the reverse (an SR-18 byte with the XR20 header) is worth a warning.
      if (key !== null && header !== null && header !== key && !(key === "xr20" && header === "sr18")) {
        warning = `the product byte says ${product} but the reply came with the ${HEADER_NAMES[header]} header`;
      }
      return { byte: b, key, product, header, warning };
    });
  }

  poke(addr: number, data: ArrayLike<number>): Promise<void> {
    return this.request(() => this.pokeNow(addr, data));
  }

  /**
   * The MIDI channel `layer` plays from, as the unit's Setup holds it in RAM: 0 = OMNI, 1-16. One peek of its channel
   * byte. jtx-remote `SR18.channel`.
   */
  async channel(layer: Layer): Promise<number> {
    return (await this.peek(channelAddr(layer), 1))[0] as number;
  }

  /**
   * Set `layer`'s receive channel (0 = OMNI, 1-16) in the unit's RAM: one poke of its channel byte, which reception
   * reads, so it takes effect at once (from the firmware). Never saved here: jtx-remote `SR18.set_channel` without
   * `persist` (the page never calls the save-setup routine). A value outside 0-16 is refused before a byte is sent.
   */
  setChannel(layer: Layer, ch: number): Promise<void> {
    if (!(Number.isInteger(ch) && ch >= 0 && ch <= CHANNEL_MAX)) {
      return Promise.reject(new TransportRefused(`channel is 0 (OMNI) .. ${CHANNEL_MAX}, not ${String(ch)}. Refused.`));
    }
    let at: number;
    try {
      at = channelAddr(layer);
    } catch (e) {
      return Promise.reject(e);
    }
    return this.poke(at, [ch]);
  }

  /** Run the routine at `target`; its d0 (unsigned). */
  call(target: number): Promise<number> {
    return this.request(() => this.callNow(target));
  }

  /** Make NOR `bank` (0..31) visible in the 0x20000000 window. Writes the latch only; the NOR is not touched. */
  selectBank(bank: number): Promise<void> {
    return this.request(() => this.selectBankNow(bank));
  }

  /**
   * `length` bytes from absolute NOR offset `flashOff`, switching banks as needed; bank 0 is selected again at the
   * end unless `restore` is false. Non-destructive: only the latch is written.
   */
  readFlash(
    flashOff: number,
    length: number,
    opts: { restore?: boolean; progress?: (done: number, total: number) => void } = {},
  ): Promise<Bytes> {
    return this.request(() => this.readFlashNow(flashOff, length, opts.restore ?? true, opts.progress));
  }

  readBank(bank: number, progress?: (done: number, total: number) => void): Promise<Bytes> {
    return this.readFlash(bank * FLASH_BANK_BYTES, FLASH_BANK_BYTES, { progress });
  }

  // -- the bodies (callers hold the mutex)
  private async peekNow(addr: number, length: number): Promise<Bytes> {
    refuseCoreMmr(addr, length, "peek");
    const parts: Bytes[] = [];
    let got = 0;
    while (got < length) {
      const n = Math.min(MON_MAX_PEEK, length - got);
      const a = addr + got;
      await this.resync();
      // a reply for another address or length is a stray (a late one, or a duplicate): skipped, counted
      const p = await this.ask(PEEK, [...v7(a, 5), ...v7(n, 2)], (q) => fromV7(q.slice(0, 5)) === a && fromV7(q.slice(5, 7)) === n);
      if (p === null) throw new SR18Error(`no peek reply for ${hex(a)} (+${n})`);
      const data = fromNibbles(p.slice(7)).subarray(0, n);
      if (data.length === 0) throw new SR18Error(`peek ${hex(a)}: the reply carries no data`); // else: forever
      parts.push(data);
      got += data.length;
    }
    const out = new Uint8Array(got);
    let at = 0;
    for (const d of parts) {
      out.set(d, at);
      at += d.length;
    }
    return out;
  }

  private checkPoke(addr: number, length: number): void {
    // The wire carries 35 bits of address in two's complement: a negative or fractional address would land where
    // the ranges below never look. Whatever `guard` says, only a whole 32-bit address goes out.
    if (!(Number.isInteger(addr) && addr >= 0 && addr <= 0xffffffff && Number.isInteger(length) && length >= 0)) {
      throw new TransportRefused(`poke ${String(addr)} (+${String(length)}): not a 32-bit address and length. Refused.`);
    }
    refuseCoreMmr(addr, length, "poke");
    if (inAppData(addr, length)) {
      const h = (r: readonly [number, number]) => `${hex(r[0])}-${hex(r[1])}`;
      throw new TransportRefused(
        `poke ${hex(addr)} (+${length}) is in the app's data block (${h(APP_DATA)}, or its mirror ${h(APP_DATA_MIRROR)}): ` +
          `its menu tables live there, and a page opened later would freeze the unit. Refused.`,
      );
    }
    if (!this.guard) return;
    const ok = POKE_ALLOWED.some(([lo, hi]) => addr >= lo && addr + length <= hi);
    if (!ok) {
      throw new TransportRefused(
        `poke ${hex(addr)} (+${length}) is outside what this page writes (${POKE_ALLOWED.map((r) => r[2]).join(", ")}). Refused.`,
      );
    }
  }

  /** Does a wire poke of `length` bytes at `addr` count towards the 6-poke rule? */
  private static counts(addr: number, length: number): boolean {
    const inStub =
      (addr >= FW_CODE && addr + length <= FW_CODE + FLASHWRITE.length) ||
      (addr >= FW_CODE_V2 && addr + length <= FW_CODE_V2 + FLASHWRITE_V2.length);
    const inIdle = addr >= IDLE && addr + length <= IDLE + 8; // keys need no call at all
    return !(inStub || inIdle || addr === FLASH_BANK_LATCH);
  }

  /** Refuse, before any byte is sent, a poke whose 48-byte chunks would take the count past the 6-poke rule. */
  private checkCount(addr: number, length: number): void {
    if (!this.guard) return;
    let n = 0;
    for (let done = 0; done < length; done += MON_MAX_POKE) {
      if (SR18.counts(addr + done, Math.min(MON_MAX_POKE, length - done))) n++;
    }
    if (this.pokesSinceCall + n > RUN) {
      throw new TransportRefused(
        `poke ${hex(addr)} (+${length}): ${n} more poke${n === 1 ? "" : "s"} after ${this.pokesSinceCall} without a ` +
          `call (at most ${RUN}). Refused.`,
      );
    }
  }

  private async pokeNow(addr: number, data: ArrayLike<number>): Promise<void> {
    const bytes = Uint8Array.from(data);
    refuseCoreMmr(addr, bytes.length, "poke");
    this.checkPoke(addr, bytes.length);
    this.checkCount(addr, bytes.length);
    for (let done = 0; done < bytes.length; done += MON_MAX_POKE) {
      const chunk = bytes.subarray(done, done + MON_MAX_POKE);
      const a = addr + done;
      await this.resync();
      if (SR18.counts(a, chunk.length)) this.pokesSinceCall++;
      const p = await this.ask(POKE, [...v7(a, 5), ...v7(chunk.length, 2), ...nibbles(chunk)], (q) => fromV7(q.slice(0, 5)) === a); // another address: a stray
      if (p === null) throw new SR18Error(`no poke reply for ${hex(a)} (+${chunk.length})`);
      let sum = 0;
      for (const b of chunk) sum += b;
      const want = sum & 0x7f;
      if (p[5] !== want) {
        throw new SR18Error(
          `poke ${hex(a)}: unit's sum 0x${(p[5] ?? 0).toString(16)} != 0x${want.toString(16)} (bytes not stored)`,
        );
      }
    }
  }

  /**
   * For a page that is going away (the tab closing) only: pokes of one byte each into the idle key bytes, sent at
   * once, without the request queue and without waiting for replies no one will read (the keys a page let go of as
   * it closed). Every check a poke gets still applies, and nothing goes to a real unit that hasn't answered as V2.07
   * The driver is left stale. False when nothing was sent.
   */
  pokesAtOnce(writes: ReadonlyArray<readonly [number, number]>): boolean {
    if (this.requireAnswer && !this.answered) return false;
    if (!writes.length) return false;
    for (const [addr] of writes) {
      if (!(addr >= IDLE && addr < IDLE + 8)) throw new TransportRefused(`poke ${hex(addr)} at once: only the idle key bytes. Refused.`);
      this.checkPoke(addr, 1);
    }
    for (const [addr, b] of writes) this.line.sendNow(Uint8Array.from(frame(POKE, [...v7(addr, 5), ...v7(1, 2), ...nibbles([b & 0xff])])));
    this.stale = true;
    return true;
  }

  /** Its reply carries no address, so after any timeout `resync` runs first; a call is never sent again by itself. */
  private async callNow(target: number): Promise<number> {
    await this.resync();
    this.pokesSinceCall = 0;
    const p = await this.ask(CALL, v7(target, 5));
    if (p === null) throw new SR18Error(`no call reply from ${hex(target)}`);
    return fromV7(p.slice(0, 5));
  }

  private async selectBankNow(bank: number): Promise<void> {
    if (!(Number.isInteger(bank) && bank >= 0 && bank < FLASH_NUM_BANKS)) {
      throw new SR18Error(`bank is 0..${FLASH_NUM_BANKS - 1}`);
    }
    await this.pokeNow(FLASH_BANK_LATCH, [(bank << 8) & 0xff, (bank << 8) >> 8 & 0xff]);
  }

  private async readFlashNow(
    flashOff: number,
    length: number,
    restore: boolean,
    progress?: (done: number, total: number) => void,
  ): Promise<Bytes> {
    const total = FLASH_NUM_BANKS * FLASH_BANK_BYTES;
    if (flashOff < 0 || length < 0 || flashOff + length > total) {
      throw new SR18Error(`flash range 0x${flashOff.toString(16)}+${length} is outside 0..0x${total.toString(16)}`);
    }
    const out = new Uint8Array(length);
    let got = 0;
    let cur: number | null = null;
    try {
      while (got < length) {
        const off = flashOff + got;
        const bank = Math.floor(off / FLASH_BANK_BYTES);
        const within = off % FLASH_BANK_BYTES;
        if (bank !== cur) {
          await this.selectBankNow(bank);
          cur = bank;
        }
        const take = Math.min(length - got, FLASH_BANK_BYTES - within);
        const part = await this.peekNow(FLASH_WINDOW + within, take);
        out.set(part, got);
        got += part.length;
        progress?.(got, length);
      }
    } finally {
      if (restore && cur !== null && cur !== 0) await this.selectBankNow(0);
    }
    return out;
  }
}
