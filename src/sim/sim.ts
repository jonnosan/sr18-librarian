/**
 * A simulated SR-18 on the wire: a Port that answers the V2.07 monitor as the unit does. In the page it is the
 * "Demo unit"; in the tests the parity vectors replay jtx-remote's transcripts against it.
 *
 * Port of jtx-remote `jtxremote/devices/sr18_sim.py` (SimSR18), the parts milestone M1 needs: ping, peek, poke,
 * call, the NOR bank latch (a Note On re-latches it, as playing a sample does), a stock unit's silence, MIDI THRU
 * and duplicated replies, power cycles, and the rules the unit enforces by wedging. Both RAM stubs' ops run in
 * `stub.ts`: v1 (bank-relative, the host latches) and v2 (absolute, the stub latches; untested on a unit), with the
 * NOR erase and program, the serial flash, and the panel's routines. Powered on holding REC it is the boot loader instead
 * (Download Ready, M3): it takes firmware-update and recovery blocks (`src/loader/download.ts`'s format), hangs on
 * a bad one, and after a power cycle runs the app whose version string the NOR holds (`os: "auto"`).
 *
 * A peek reply carries no checksum, so a byte garbled on the line arrives as data: `garble(norOff)` flips one byte
 * of the next peek reply that covers that NOR offset (once), as a test of `dumpRom`'s on-unit check.
 *
 * Two write-test hooks, the same as the vectors' `WriteSim`: `garblePokes` {k: i} stores the k-th data poke into the
 * staging buffer, answers it with the right sum, then flips its byte i (a piece that did not land); `noteBeforeOps`
 * [[op, nth]] has a Note On arrive just before the nth call of stub op `op` (the old stub's bank-latch hazard).
 * `noteArrives()` is the same Note On at any moment, for the demo.
 *
 * What the unit plays: it reads its samples and keymaps into a cache at power-on, so a sound-ROM write is heard only
 * after a power cycle; `heard` reads the NOR as it was at the last power-on. The user memory is mounted at power-on
 * too: `mountedSf` is the serial flash as it was then (`userFiles()` decodes it).
 *
 * Rules (strict: a broken rule throws SimRuleBroken; otherwise the sim wedges as the unit does and stops
 * replying until `powerCycle()`):
 * - a peek or poke of the Blackfin core MMRs (>= 0xFFE00000) halts the unit;
 * - a poke into 0x200210-0x20023F (live app code; measured) wedges it;
 * - a poke into the app's loaded data block 0x425270-0x42E6E2 (`APP_DATA`: assert text, but also the page code's
 *   `switch` jump tables), or into its mirror 2 MB up, is a host error: recorded (thrown when strict), then stored and
 *   answered as the unit does; it would freeze later, when a page whose table was overwritten opens (read from the
 *   code: the RECORD SETUP hang, with the v1 stub then at 0x425D00). Nothing of ours, the monitor's included, writes
 *   there, so nothing is exempt;
 * - the stub called before it is loaded crashes it;
 * - more than `run` (6) data pokes between two calls: recorded (thrown when strict), then the poke is stored and
 *   answered as the unit does; no wedge (the writer's policy, not a limit of the unit). Pokes of the stub's code,
 *   of the latch and of the idle key bytes do not count.
 *
 * The key matrix as the 1.02 app reads it (jtx-remote's sim; src/write/keys.ts): raw rows (FF; `finger()` presses a
 * key for real), idle bytes (written at power-on only), pressed = raw XOR idle, a debounce that accepts a lone key
 * after 1 ms (6 ms when its row has two or more) and keeps a released key 30 ms, the held bitmap, the last-reported
 * state, one event per change from the highest changed bit, each through the same key handler as an op-8
 * broadcast: DRUM / PERC / BASS toggle that layer's mute byte while MUTE's bit is held (else select the layer); MUTE
 * does nothing itself; INC / DEC (and the PAGE keys) move `tempo` while TAP is held; REC toggles `recReady` only with
 * its own bit held; INC, DEC and the PAGE keys repeat past 400 ms held. It runs at every message and on `settle()`.
 * Host rules: a poke of the raw rows, the bitmap, the reported state or idle bytes 6-7; an idle change sooner than
 * 10 ms after a key went down or 40 ms after one was let go.
 */
import type { Bytes, Port } from "../core/port";
import { sleep } from "../core/port";
import {
  CALL,
  ERROR,
  PEEK,
  PING,
  POKE,
  REPLY,
  frame,
  fromNibbles,
  fromV7,
  nibbles,
  parse,
  v7,
  type Product,
} from "../core/wire";
import {
  CORE_MMR_LO,
  FLASH_BANK_BYTES,
  FLASH_BANK_LATCH,
  FLASH_NUM_BANKS,
  FLASH_WINDOW,
  LAYERS,
  PRODUCT_BYTE,
  SAVE_SETUP,
  SETUP_BASE,
  channelAddr,
  type Layer,
} from "../core/monitor";
import {
  BUF,
  CUR_PLAYER,
  FILESYS_PTR,
  FLASHWRITE,
  FLASHWRITE_V2,
  FW_CODE,
  FW_CODE_V2,
  FW_PARAMS,
  APP_DATA,
  APP_DATA_MIRROR,
  RUN,
  RUNNING,
  SCREEN,
  SONG_MGR,
  STAGE,
} from "../write/stub";
import { readFiles, sfBlocks } from "../formats/sr18file";
import { runStubOp, runStubV2Op } from "./stub";
import { AUTO_REPEAT, BITMAP, IDLE, KEY_BLOCK, LAYER_KEYS, MUTES, RAW, REPORTED, ROWS, codeOf, where } from "../write/keys";
import { KEYS } from "../write/stub";
import { readU32le } from "../core/wire";
import { BLINK as DISPLAY_BLINK, GLASS as DISPLAY_GLASS, LEDS as DISPLAY_LEDS, PAD_LEDS, WORDS as DISPLAY_WORDS } from "../write/display";

export const NOR_BYTES = FLASH_NUM_BANKS * FLASH_BANK_BYTES; // 32 MB
export const SF_BYTES = 0x100000; // the serial flash (user memory), 1 MB
export const RAM_BYTES = 0x600000; // RAM modelled as bytes; above it, a sparse map
/** The sim's screen while running (jtx-remote `sr18_sim.PLAYING_TEXT`): a model, not the unit's layout. */
export const PLAYING_TEXT = "BEAT 001";
export const APP_AT = 0x20000;
export const VERSION_AT = APP_AT + 0x42af4;
export const WEDGE_POKES = [0x200210, 0x200240] as const;
export const FILESYS_AT = 0x00430000;
export const BAUD = 31250;
export const BOOT_LOADER_END = APP_AT; // NOR below this is the boot loader
export const UPDATE_HEADER = [0x00, 0x00, 0x0e, 0x2d, 0x03] as const; // the loader's SysEx header
export const SECTOR_BYTES = 0x20000;
export const MON_VER = 0x01;
export const MON_SIG = 0x4d;
/** Idle byte 6: the footswitch state at power-on (a model). */
export const FOOTSWITCH_AT_BOOT = 0x00;
export const ACCEPT_LONE = 0.001;
export const ACCEPT_MULTI = 0.006;
export const RELEASE_HOLD = 0.03;
export const REPEAT_FIRST = 0.4;
export const REPEAT_EVERY = 0.1;
export const MIN_AFTER_DOWN = 0.01;
export const MIN_AFTER_UP = 0.04;

export class SimRuleBroken extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SimRuleBroken";
  }
}

export class SimClock {
  constructor(public t = 0) {}
  monotonic(): number {
    return this.t;
  }
  advance(seconds: number): void {
    this.t += Math.max(seconds, 0);
  }
}

/**
 * The 32 MB NOR, held sparsely: a bank nobody wrote reads as erased (0xFF). It also keeps the bytes each 128 KB
 * sector had at the last power-on (`readBoot`), saved when a tracked write first touches the sector.
 */
export class Nor {
  private banks: (Uint8Array | null)[] = new Array(FLASH_NUM_BANKS).fill(null);
  private boot = new Map<number, Uint8Array>();

  /** A power-on: what the NOR holds now is what the unit plays until the next one. */
  powerOn(): void {
    this.boot.clear();
  }

  /** Which 128 KB sectors have been written since the last power-on. */
  changedSincePowerOn(): number[] {
    return [...this.boot.keys()].sort((a, b) => a - b);
  }

  /** The NOR as it was at the last power-on. */
  readBoot(off: number, n: number): Uint8Array {
    const out = this.read(off, n);
    for (const [s, old] of this.boot) {
      const lo = Math.max(s, off);
      const hi = Math.min(s + SECTOR_BYTES, off + n);
      if (lo < hi) out.set(old.subarray(lo - s, hi - s), lo - off);
    }
    return out;
  }

  read(off: number, n: number): Uint8Array {
    const out = new Uint8Array(n).fill(0xff);
    for (let i = 0; i < n; ) {
      const o = off + i;
      if (o >= NOR_BYTES) break;
      const b = Math.floor(o / FLASH_BANK_BYTES);
      const w = o % FLASH_BANK_BYTES;
      const take = Math.min(n - i, FLASH_BANK_BYTES - w);
      const bank = this.banks[b];
      if (bank) out.set(bank.subarray(w, w + take), i);
      i += take;
    }
    return out;
  }

  /** Write `data` at `off`. `tracked` (the default) keeps each touched sector's power-on bytes; setup writes don't. */
  write(off: number, data: ArrayLike<number>, tracked = true): void {
    if (tracked) {
      for (let s = Math.floor(off / SECTOR_BYTES) * SECTOR_BYTES; s < Math.min(off + data.length, NOR_BYTES); s += SECTOR_BYTES) {
        if (!this.boot.has(s)) this.boot.set(s, this.read(s, SECTOR_BYTES));
      }
    }
    for (let i = 0; i < data.length; ) {
      const o = off + i;
      if (o >= NOR_BYTES) break;
      const b = Math.floor(o / FLASH_BANK_BYTES);
      const w = o % FLASH_BANK_BYTES;
      const take = Math.min(data.length - i, FLASH_BANK_BYTES - w);
      let bank = this.banks[b];
      if (!bank) bank = this.banks[b] = new Uint8Array(FLASH_BANK_BYTES).fill(0xff);
      for (let j = 0; j < take; j++) bank[w + j] = (data[i + j] as number) & 0xff;
      i += take;
    }
  }
}

export interface SimOptions {
  /**
   * "xr20": an Akai XR20 (same board, same app): the product byte reads 1 and the replies carry the XR20 header
   * (V2.07 as built replies with the SR-18 header on both; the sim answers with the product's own). Untested on a unit.
   */
  product?: Product;
  /** "V2.07" answers the monitor; "1.02" is stock and silent; "auto" reads the version string in the NOR. */
  os?: "V2.07" | "1.02" | "auto";
  strict?: boolean;
  run?: number;
  record?: boolean;
  screen?: string;
  noteBank?: number;
  /** MIDI THRU on: every message we send also comes straight back. */
  thru?: boolean;
  /** Every reply arrives twice. */
  duplicate?: boolean;
  /** Test hook: answer these request ops with an ERROR reply carrying this payload. */
  refuse?: Record<number, number[]>;
  /** Test hook: answer ping with this payload instead of [version, signature]. */
  pingPayload?: number[] | null;
  /** Wait real time in `recv` when nothing is queued (the page's Demo unit); tests leave it off. */
  realtime?: boolean;
  /** Seconds the clock advances when a stub op runs, by op code. */
  opSeconds?: Record<number, number>;
  label?: string;
  /** The serial flash's bytes (its size sets the user memory's: 1 MB, or 128 KB); erased 1 MB when left out. */
  sf?: Uint8Array;
  /** Test hook: {k: i}: the k-th data poke into the staging buffer lands with its byte i flipped (sum still right). */
  garblePokes?: Record<number, number>;
  /** Test hook: [[op, nth]]: a Note On arrives just before the nth call (from 0) of stub op `op`. */
  noteBeforeOps?: [number, number][];
  /**
   * Test hook: NOR sector bases whose next erase in Download Ready the boot loader misjudges as failed (once each):
   * it erases the sector, skips the rest of that block and carries on, leaving 0xFF (seen on a unit, 25 Dec 2026).
   */
  misjudgeErase?: number[];
}

export class SimSR18 implements Port {
  readonly label: string;
  readonly osSetting: "V2.07" | "1.02" | "auto";
  readonly product: Product;
  readonly nor = new Nor();
  sf: Uint8Array;
  /** The serial flash as the unit mounted it at the last power-on. */
  mountedSf: Uint8Array = new Uint8Array(0);
  /** The latch the app's own mapper believes in: the v2 stub puts it back after each op. */
  shadowBank = 0;
  /** v2: the sample DMA never stops, so its NOR ops answer E_BUSY. */
  dmaStuck = false;
  readonly garblePokes: Map<number, number>;
  readonly noteBeforeOps: [number, number][];
  /** Data pokes into the staging buffer so far, and stub calls so far by op code (for the hooks). */
  bufPokes = 0;
  readonly opCounts = new Map<number, number>();
  ram: Uint8Array = new Uint8Array(RAM_BYTES);
  mem = new Map<number, number>();
  bank = 0;
  mode: "app" | "download" = "app";
  os: "V2.07" | "1.02" = "V2.07";
  wedged: string | null = null;
  pokesSinceCall = 0;
  readonly violations: string[] = [];
  readonly poked: [number, number][] = [];
  readonly fnCalls: [number, number, number][] = [];
  readonly calls = new Map<number, number>();
  readonly transcript: ["in" | "out", Bytes][] = [];
  readonly clock = new SimClock();
  readonly strict: boolean;
  readonly runMax: number;
  readonly record: boolean;
  readonly screenText: string;
  readonly noteBank: number;
  thru: boolean;
  duplicate: boolean;
  refuse: Map<number, number[]>;
  pingPayload: number[] | null;
  readonly realtime: boolean;
  readonly opSeconds: Record<number, number>;
  /** Sector bases whose next loader erase is misjudged (the `misjudgeErase` hook; the Demo unit may add one). */
  readonly misjudgeErase: Set<number>;
  /** Blocks the loader skipped after a misjudged erase since power-on (the screen flashed "Failed"). */
  eraseFailures = 0;
  /** In Download Ready: "ready", or hung ("csum": a bad block; "overflow": a block over 192 bytes, counter 0k). */
  downloadState: "ready" | "csum" | "overflow" = "ready";
  /** The loader's kB counter, in bytes. */
  downloadBytes = 0;
  /** One past the last byte the latest block wrote: the unit's counter shows (this - 1) / 1024, the address reached,
   * not a byte count (a unit, 24 Dec 2026: "download 4735k" after sector 0x480000). */
  downloadEnd = 0;
  /** NOR offsets whose next peek reply is garbled (once each). */
  readonly garbles: number[] = [];
  /** Every key event the app took: [code, "down" | "up"]. */
  keyEvents: [number, "down" | "up"][] = [];
  /** The tempo, as TAP + INC / DEC moves it (a model). */
  tempo = 120;
  recReady = false;
  /** PTN PLAY toggles the Pattern Play page (a model). */
  patternPlay = false;
  private since = new Map<number, number>();
  private down = new Uint8Array(ROWS);
  private reported = new Uint8Array(ROWS);
  private repeats = new Map<number, number>();
  private idleChange: [number, "down" | "up"] | null = null;
  private out: Bytes[] = [];
  private stored: Partial<Record<Layer, number>> = {};
  private readonly factory: Record<Layer, number> = { drums: 10, perc: 10, bass: 1 };
  private listeners = new Set<(m: Bytes) => void>();
  private sentListeners = new Set<(m: Bytes) => void>();
  private keyListeners = new Set<(code: number, down: boolean) => void>();

  constructor(opts: SimOptions = {}) {
    this.osSetting = opts.os ?? "V2.07";
    this.product = opts.product ?? "sr18";
    if (this.product !== "sr18" && this.product !== "xr20") throw new Error(`product is "sr18" or "xr20"`);
    this.strict = opts.strict ?? true;
    this.runMax = opts.run ?? RUN;
    this.record = opts.record ?? false;
    this.screenText = opts.screen ?? "Rock 1";
    this.noteBank = opts.noteBank ?? 0x10;
    this.thru = opts.thru ?? false;
    this.duplicate = opts.duplicate ?? false;
    this.refuse = new Map(Object.entries(opts.refuse ?? {}).map(([k, v]) => [Number(k), v]));
    this.pingPayload = opts.pingPayload ?? null;
    this.realtime = opts.realtime ?? false;
    this.opSeconds = opts.opSeconds ?? {};
    this.label = opts.label ?? "Demo unit";
    this.sf = opts.sf ? Uint8Array.from(opts.sf) : new Uint8Array(SF_BYTES).fill(0xff);
    this.garblePokes = new Map(Object.entries(opts.garblePokes ?? {}).map(([k, v]) => [Number(k), v]));
    this.noteBeforeOps = (opts.noteBeforeOps ?? []).map(([a, b]) => [a, b]);
    this.misjudgeErase = new Set(opts.misjudgeErase ?? []);
    this.powerCycle();
  }

  // -- power
  /** Power off and on: RAM is lost, the latch is bank 0, the Setup reloads from its saved copy. */
  powerCycle(hold: "REC" | null = null): void {
    this.ram = new Uint8Array(RAM_BYTES);
    this.mem = new Map();
    this.bank = 0;
    this.pokesSinceCall = 0;
    this.wedged = null;
    this.out = [];
    this.putU32(FILESYS_PTR, FILESYS_AT);
    this.putU32(FILESYS_AT + 4, Math.floor(this.sf.length / 64));
    this.putU32(CUR_PLAYER, 1);
    this.putU32(SONG_MGR, 2);
    this.show();
    for (const name of Object.keys(LAYERS) as Layer[]) {
      this.ram[channelAddr(name)] = this.stored[name] ?? this.factory[name];
    }
    this.ram[PRODUCT_BYTE] = this.product === "xr20" ? 1 : 0; // the app's start-up product probe
    this.ram.set([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, FOOTSWITCH_AT_BOOT, 0], RAW);
    this.ram.set(this.ram.slice(RAW, RAW + 8), IDLE);
    this.ram.set([0, 0, 0], MUTES);
    this.since = new Map();
    this.down = new Uint8Array(ROWS);
    this.reported = new Uint8Array(ROWS);
    this.repeats = new Map();
    this.idleChange = null;
    this.keyEvents = [];
    this.tempo = 120;
    this.recReady = false;
    this.patternPlay = false;
    this.nor.powerOn();
    this.mountedSf = Uint8Array.from(this.sf);
    this.mode = hold === "REC" ? "download" : "app";
    this.downloadState = "ready";
    this.downloadBytes = 0;
    this.downloadEnd = 0;
    this.eraseFailures = 0;
    if (this.osSetting === "auto") {
      const v = this.nor.read(VERSION_AT, 5);
      this.os = String.fromCharCode(...v) === "V2.07" ? "V2.07" : "1.02";
    } else this.os = this.osSetting;
    this.show();
  }

  /** Flip one byte of the next peek reply that covers NOR `norOff` (the NOR itself is unchanged). */
  garble(norOff: number): void {
    this.garbles.push(norOff);
  }

  /** What playing a sample does to the NOR latch. */
  relatch(bank: number): void {
    this.bank = bank;
  }

  /** A Note On arrives now (the demo's hook): the latch moves to `noteBank`, as playing a sample does. */
  noteArrives(): void {
    this.relatch(this.noteBank);
  }

  /** What the unit plays now: the NOR as it was at the last power-on (its sample cache). */
  heard = async (off: number, n: number): Promise<Uint8Array> => this.nor.readBoot(off, n);

  /** The user files the unit mounted at the last power-on: {"type:id": bytes}. */
  userFiles(): Map<string, Uint8Array> {
    return readFiles(sfBlocks(this.mountedSf));
  }

  // -- the Port
  send(msgIn: ArrayLike<number>): void {
    const msg = Uint8Array.from(msgIn);
    this.log("in", msg);
    for (const fn of this.sentListeners) fn(msg);
    this.clock.advance((msg.length * 10) / BAUD);
    if (this.thru) this.emit(msg);
    if (this.wedged) return;
    if (this.mode === "download") {
      this.download(msg);
      return;
    }
    this.scan();
    if (msg.length === 3 && ((msg[0] as number) & 0xf0) === 0x90 && msg[2]) {
      this.relatch(this.noteBank);
      return;
    }
    const p = parse(msg);
    if (p === null || this.os !== "V2.07") return; // stock: the parser rejects 0x08, nothing comes back
    const { op, payload: pl } = p;
    const refused = this.refuse.get(op);
    if (refused) return this.reply(ERROR, refused);
    if (op === PING) {
      this.reply(PING | REPLY, this.pingPayload ?? [MON_VER, MON_SIG]);
    } else if (op === PEEK && pl.length >= 7) {
      const a = fromV7(pl.slice(0, 5));
      const n = fromV7(pl.slice(5, 7));
      if (a + Math.max(n, 1) > CORE_MMR_LO) return this.break(`peek 0x${a.toString(16)}: the core MMRs halt the unit`, true);
      this.reply(PEEK | REPLY, [...pl.slice(0, 7), ...nibbles(this.garbled(a, this.read(a, n)))]);
    } else if (op === POKE && pl.length >= 7) {
      this.pokeOp(pl);
    } else if (op === CALL && pl.length >= 5) {
      this.pokesSinceCall = 0;
      const d0 = this.callOp(fromV7(pl.slice(0, 5)));
      if (d0 !== null) this.reply(CALL | REPLY, v7(d0 >>> 0, 5));
    } else {
      this.reply(ERROR, [op]);
    }
  }

  async recv(ms: number, signal?: AbortSignal): Promise<Bytes | null> {
    const m = this.out.shift();
    if (m) {
      this.clock.advance((m.length * 10) / BAUD);
      return m;
    }
    if (ms <= 0) return null;
    if (!this.realtime) {
      this.clock.advance(ms / 1000); // as the Python sim: a wait that finds nothing costs its timeout
      return null;
    }
    await sleep(Math.min(ms, 50), signal); // the Demo unit: real time passes, in short steps
    return this.recv(ms - 50, signal);
  }

  drain(): void {
    for (let m = this.out.shift(); m; m = this.out.shift()) this.clock.advance((m.length * 10) / BAUD);
  }

  listen(fn: (m: Bytes) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Every key event the app takes, as it takes it (after the debounce, as `keyEvents` records them), auto-repeats
   * included; returns an unsubscribe. The Demo unit's pad sounds (src/ui/demoSound.ts) listen here. A listener that
   * throws is ignored: the unit's key handling goes on.
   */
  onKey(fn: (code: number, down: boolean) => void): () => void {
    this.keyListeners.add(fn);
    return () => this.keyListeners.delete(fn);
  }

  /** The layer the pads play now (Setup.Bank: 0 DRUMS, 1 PERC, 2 BASS), as DRUM, PERC and BASS select it. */
  selectedLayer(): number {
    return this.ram[SETUP_BASE] as number;
  }

  /** Every message sent to the sim, as it arrives (the page's MIDI log); returns an unsubscribe. */
  onSent(fn: (m: Bytes) => void): () => void {
    this.sentListeners.add(fn);
    return () => this.sentListeners.delete(fn);
  }

  close(): void {
    this.out = [];
  }

  // -- the boot loader (Download Ready)
  /**
   * One update / recovery block, as the loader takes it: checksum-gated (a bad one hangs it), the 128 KB sector
   * erased when the block starts on a sector boundary, then the bytes programmed. A block that runs into a new
   * sector part-way erases it too (the loader erases when one of its 32-byte pages starts on a 128 KB boundary:
   * V2.07's messages 682 and 1365; seen on a unit, 25 Dec 2026). The rare misjudged erase is the `misjudgeErase`
   * hook: the sector is erased, the rest of the block skipped, the next block taken. Not modelled: the bytes the
   * loader drops during an erase with no wait after the block.
   */
  private download(msg: Uint8Array): void {
    if (this.downloadState !== "ready") return; // hung: nothing more until a power cycle
    if (msg.length < 8 || msg[0] !== 0xf0 || msg[msg.length - 1] !== 0xf7) return;
    if (!UPDATE_HEADER.every((b, k) => msg[1 + k] === b)) return;
    const payload = msg.subarray(6, msg.length - 1);
    if ((7 * payload.length) % 8) {
      this.downloadState = "csum"; // a zero-padded short stream mis-decodes
      return;
    }
    const raw: number[] = [];
    let acc = 0;
    let nbits = 0;
    for (const g of payload) {
      acc = (acc << 7) | (g & 0x7f);
      nbits += 7;
      if (nbits >= 8) {
        nbits -= 8;
        raw.push((acc >> nbits) & 0xff);
        acc &= (1 << nbits) - 1;
      }
    }
    const dataLen = raw.length - 11;
    if (dataLen > 192) {
      this.downloadState = "overflow"; // overruns the receive buffer: the counter shows 0k
      return;
    }
    let x = 0;
    for (let i = 0; i < raw.length - 1; i++) x ^= raw[i] as number;
    if (dataLen < 0 || x !== raw[raw.length - 1]) {
      this.downloadState = "csum";
      return;
    }
    const addr = readU32le(raw, dataLen);
    if (addr < BOOT_LOADER_END) this.violations.push(`download at NOR 0x${addr.toString(16)}: the boot loader's own sectors`);
    const erased = new Uint8Array(SECTOR_BYTES).fill(0xff);
    let stop = addr + dataLen;
    for (let b = Math.ceil(addr / SECTOR_BYTES) * SECTOR_BYTES; b < addr + dataLen; b += SECTOR_BYTES) {
      this.nor.write(b, erased); // a sector the block starts on or runs into
      if (this.misjudgeErase.delete(b)) {
        stop = b; // taken for failed: the rest of this block is skipped ("Failed" flashes), the next block taken
        this.eraseFailures++;
        break;
      }
    }
    const end = Math.min(stop, NOR_BYTES);
    if (end > addr) {
      const cur = this.nor.read(addr, end - addr);
      for (let i = 0; i < cur.length; i++) cur[i] = (cur[i] as number) & (raw[i] as number); // programming clears bits
      this.nor.write(addr, cur);
    }
    this.downloadBytes += dataLen;
    this.downloadEnd = addr + dataLen;
  }

  /** What the unit's screen shows (the page's Demo unit card). */
  screen(): string {
    if (this.mode === "download") {
      if (this.downloadState === "csum") return "download csum!";
      if (this.downloadState === "overflow") return "Download 0k";
      return this.downloadBytes ? `Download ${Math.floor((this.downloadEnd - 1) / 1024)}k` : "Download Ready";
    }
    return this.os === "V2.07" ? `${this.screenText} (V2.07)` : `${this.screenText} (V1.02)`;
  }

  // -- for tests and the page
  running(): boolean {
    return this.ram[RUNNING] !== 0;
  }

  /**
   * The running flag, and the screen buffer with it (jtx-remote `SimSR18._run`): the PLAY (PAUSE) key (a toggle),
   * the STOP key and the transport routines come here, as does the page's Demo PLAY/STOP button.
   */
  setRunning(on: boolean): void {
    this.ram[RUNNING] = on ? 1 : 0;
    this.show();
  }

  /**
   * The screen buffer as the sim draws it: `screenText` while stopped, PLAYING_TEXT while running (a model). The
   * model block at SCREEN keeps jtx-remote's sim's shape (24 characters, spaces: its vectors read it); the glass copy,
   * the indicator words and the light bytes (`src/write/display.ts`) are the Demo unit's own model, in the layout the
   * firmware uses, enough for the page: the pattern page's indicators, a muted layer flashing, Pattern Play, the
   * PLAY, MUTE, A and REC lights and the pads.
   */
  private show(): void {
    const running = !!this.ram[RUNNING];
    const text = (running ? PLAYING_TEXT : this.screenText).slice(0, 24).padEnd(24, " ");
    for (let i = 0; i < 24; i++) this.ram[SCREEN + i] = text.charCodeAt(i) & 0xff;
    // the glass: field 0 (8), field 1 (6), the pattern number (2), the tempo (3), no cursor
    const g = new Uint8Array(24);
    const put = (at: number, n: number, t: string) => {
      const p = t.slice(0, n).padEnd(n, " ");
      for (let i = 0; i < n; i++) g[at + i] = p.charCodeAt(i) & 0x7f;
    };
    put(0, 8, text.slice(0, 8));
    put(9, 6, text.slice(8, 14).trim());
    put(16, 2, "00");
    put(19, 3, String(Math.max(0, Math.min(999, this.tempo))).padStart(3, " "));
    g[23] = 0xff;
    const mutes = [0, 1, 2].map((i) => this.ram[MUTES + i] as number);
    const layer = this.ram[SETUP_BASE] as number;
    const LAYER_BIT = [12, 11, 19];
    let w0 = (1 << 7) | (1 << 4) | (1 << 6) | (1 << 28); // PATTERN, TEMPO, PRESET, A
    if (this.patternPlay) w0 |= 1 << 24; // PTN PLAY
    else w0 |= (1 << 9) | (1 << 13); // the QUANTIZE and SWING labels
    let blink = 0;
    LAYER_BIT.forEach((bit, i) => {
      if (layer === i || mutes[i]) w0 |= 1 << bit;
      if (mutes[i]) blink |= 1 << bit;
    });
    const w1 = this.patternPlay ? 0 : 0x0d | 0x200; // quantize 1/16, swing OFF; hidden in Pattern Play
    const words = new Uint8Array(8);
    new DataView(words.buffer).setUint32(0, w0 >>> 0, true);
    new DataView(words.buffer).setUint32(4, w1, true);
    this.ram.set(words, DISPLAY_WORDS);
    this.ram.set(g, DISPLAY_GLASS);
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, blink >>> 0, true);
    this.ram.set(b, DISPLAY_BLINK);
    const leds = new Uint8Array(25);
    leds[16] = running ? 1 : 0; // PLAY
    leds[2] = 1; // A
    leds[18] = mutes.some((m) => m) ? 5 : 0; // MUTE blinks while a layer is muted
    leds[8] = this.recReady ? (running ? 1 : 5) : 0; // REC: blinking armed, lit recording
    for (const i of PAD_LEDS) leds[i] = running ? 0 : 1; // stopped: every pad lit
    this.ram.set(leds, DISPLAY_LEDS);
  }

  /** The panel's SEND OUT MIDI (System Setup page 17): the unit sends these messages out of its MIDI OUT. */
  sendOutMidi(messages: ArrayLike<number>[]): void {
    for (const m of messages) this.emit(Uint8Array.from(m));
  }

  /** Set the NOR's bytes (a test's or the demo's factory contents): heard at once, no power cycle needed. */
  writeNor(off: number, data: ArrayLike<number>): void {
    this.nor.write(off, data, false);
  }

  // -- internals
  private log(way: "in" | "out", msg: Bytes): void {
    if (this.record) this.transcript.push([way, msg]);
  }

  private emit(msg: Bytes): void {
    this.out.push(msg);
    this.log("out", msg);
    for (const fn of this.listeners) fn(msg);
  }

  private reply(op: number, payload: ArrayLike<number> = []): void {
    const m = Uint8Array.from(frame(op, payload, this.product));
    this.emit(m);
    if (this.duplicate) this.emit(m);
  }

  /** Record a broken rule; wedge if the unit would; throw when strict. */
  break(why: string, wedge: boolean): void {
    this.violations.push(why);
    if (wedge) this.wedged = why;
    if (this.strict) throw new SimRuleBroken(why);
  }

  private putU32(addr: number, v: number): void {
    const x = v >>> 0;
    this.ram[addr] = x & 0xff;
    this.ram[addr + 1] = (x >>> 8) & 0xff;
    this.ram[addr + 2] = (x >>> 16) & 0xff;
    this.ram[addr + 3] = (x >>> 24) & 0xff;
  }

  u32(addr: number): number {
    const b = this.read(addr, 4);
    return ((b[0] as number) | ((b[1] as number) << 8) | ((b[2] as number) << 16) | ((b[3] as number) << 24)) >>> 0;
  }

  read(addr: number, n: number): Uint8Array {
    if (addr >= FLASH_WINDOW && addr < FLASH_WINDOW + FLASH_BANK_BYTES) {
      return this.nor.read(this.bank * FLASH_BANK_BYTES + addr - FLASH_WINDOW, n);
    }
    if (addr + n <= RAM_BYTES) return this.ram.slice(addr, addr + n);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const a = addr + i;
      out[i] = a < RAM_BYTES ? (this.ram[a] as number) : (this.mem.get(a) ?? 0);
    }
    return out;
  }

  private garbled(addr: number, data: Uint8Array): Uint8Array {
    if (!this.garbles.length || !(addr >= FLASH_WINDOW && addr < FLASH_WINDOW + FLASH_BANK_BYTES)) return data;
    const o = this.bank * FLASH_BANK_BYTES + addr - FLASH_WINDOW;
    for (let k = 0; k < this.garbles.length; k++) {
      const g = this.garbles[k] as number;
      if (o <= g && g < o + data.length) {
        this.garbles.splice(k, 1);
        const out = Uint8Array.from(data);
        out[g - o] = (out[g - o] as number) ^ 0x01;
        return out;
      }
    }
    return data;
  }

  writeRam(addr: number, data: ArrayLike<number>): void {
    if (addr + data.length <= RAM_BYTES) {
      this.ram.set(Array.from(data), addr);
      return;
    }
    for (let i = 0; i < data.length; i++) {
      const a = addr + i;
      if (a < RAM_BYTES) this.ram[a] = data[i] as number;
      else this.mem.set(a, data[i] as number);
    }
  }

  private pokeOp(pl: number[]): void {
    const a = fromV7(pl.slice(0, 5));
    const n = fromV7(pl.slice(5, 7));
    const data = fromNibbles(pl.slice(7, 7 + 2 * n));
    if (a + Math.max(data.length, 1) > CORE_MMR_LO) return this.break(`poke 0x${a.toString(16)}: the core MMRs halt the unit`, true);
    if (a < WEDGE_POKES[1] && a + data.length > WEDGE_POKES[0]) {
      return this.break(`poke 0x${a.toString(16)}: live app code at 0x200210; the monitor stops`, true);
    }
    if ([APP_DATA, APP_DATA_MIRROR].some(([lo, hi]) => a < hi && a + data.length > lo)) {
      this.break(
        `poke 0x${a.toString(16)}+${data.length}: the app's data block 0x${APP_DATA[0].toString(16)}-0x${APP_DATA[1].toString(16)} ` +
          `or its mirror (live switch tables); a page opened later freezes the unit`,
        false,
      );
    }
    if (a < KEY_BLOCK[1] && a + data.length > KEY_BLOCK[0]) this.keyPoke(a, data);
    const inStub =
      (FW_CODE <= a && a + data.length <= FW_CODE + FLASHWRITE.length) ||
      (FW_CODE_V2 <= a && a + data.length <= FW_CODE_V2 + FLASHWRITE_V2.length);
    const inIdle = IDLE <= a && a + data.length <= IDLE + ROWS;
    if (!inStub && !inIdle && a !== FLASH_BANK_LATCH) {
      this.pokesSinceCall++;
      if (this.pokesSinceCall > this.runMax) {
        // recorded; the unit stores it and answers
        this.break(`poke 0x${a.toString(16)}: ${this.pokesSinceCall} pokes without a call (at most ${this.runMax})`, false);
      }
    }
    this.poked.push([a, data.length]);
    if (a === FLASH_BANK_LATCH) {
      const lo = data[0] ?? 0;
      const hi = data[1] ?? 0;
      this.bank = ((lo | (hi << 8)) >> 8) % FLASH_NUM_BANKS;
    } else if (!(a >= 0xffc00000 || (a >= 0x20000000 && a <= 0x2fffffff))) {
      this.writeRam(a, data); // MMRs and the flash windows: dropped, still acknowledged
    }
    let sum = 0;
    for (const b of data) sum += b;
    this.reply(POKE | REPLY, [...pl.slice(0, 5), sum & 0x7f]);
    if (BUF <= a && a < BUF + STAGE) {
      const k = this.bufPokes++;
      const i = this.garblePokes.get(k);
      if (i !== undefined && !this.wedged) this.ram[a + i] = (this.ram[a + i] as number) ^ 0x01;
    }
  }

  // -- the key matrix
  /**
   * The key matrix's time: the sim's clock in tests; real time for the page's Demo unit (`realtime`), whose clock
   * moves only with the bytes on the line, while the page waits real milliseconds between a key's flip and restore.
   */
  keyNow(): number {
    return this.realtime ? performance.now() / 1000 : this.clock.monotonic();
  }

  /** A finger on (or off) a key: its raw row bit, as the scan interrupt would read it. */
  finger(key: string | number, down = true): void {
    const code = codeOf(key);
    const [r, c] = where(code);
    this.scan();
    if (down) this.ram[RAW + r] = (this.ram[RAW + r] as number) & ~(1 << c) & 0xff;
    else this.ram[RAW + r] = (this.ram[RAW + r] as number) | (1 << c);
    this.since.set(code - 1, this.keyNow());
  }

  /** Let `seconds` pass with no message (the main loop keeps running): pending key events go out. */
  settle(seconds = 0.1): void {
    this.clock.advance(seconds);
    this.scan();
  }

  private isDown(code: number): boolean {
    const [r, c] = where(code);
    return !!(((this.down[r] as number) >> c) & 1);
  }

  /** The debounce, the held bitmap and the events, up to now (jtx-remote `SimSR18._scan`). */
  scan(): void {
    if (this.wedged || this.mode !== "app") return;
    const now = this.keyNow();
    const pressed: number[] = [];
    for (let r = 0; r < ROWS; r++) pressed.push(((this.ram[RAW + r] as number) ^ (this.ram[IDLE + r] as number)) & 0xff);
    for (let bit = 0; bit < 8 * ROWS; bit++) {
      const r = bit >> 3;
      const m = 1 << (bit & 7);
      const since = this.since.get(bit) ?? -1;
      const row = pressed[r] as number;
      if (row & m) {
        const need = row & (row - 1) ? ACCEPT_MULTI : ACCEPT_LONE;
        if (!((this.down[r] as number) & m) && now - since >= need) this.down[r] = (this.down[r] as number) | m;
      } else if ((this.down[r] as number) & m && now - since >= RELEASE_HOLD) {
        this.down[r] = (this.down[r] as number) & ~m & 0xff;
      }
    }
    this.ram.set(this.down, BITMAP);
    for (;;) {
      let bit = -1;
      for (let r = ROWS - 1; r >= 0 && bit < 0; r--) {
        const x = ((this.reported[r] as number) ^ (this.down[r] as number)) & 0xff;
        if (x) bit = r * 8 + (31 - Math.clz32(x)); // the highest changed bit first
      }
      if (bit < 0) break;
      const r = bit >> 3;
      const m = 1 << (bit & 7);
      this.reported[r] = (this.reported[r] as number) ^ m;
      this.ram[REPORTED + r] = this.reported[r] as number;
      this.repeats.delete(bit);
      this.key(bit + 1, !!((this.reported[r] as number) & m));
    }
    for (let bit = 0; bit < 8 * ROWS; bit++) {
      if (!(((this.reported[bit >> 3] as number) >> (bit & 7)) & 1) || !AUTO_REPEAT.has(bit + 1)) continue;
      const held = now - (this.since.get(bit) ?? now);
      const want = held < REPEAT_FIRST ? 0 : Math.trunc((held - REPEAT_FIRST) / REPEAT_EVERY) + 1;
      while ((this.repeats.get(bit) ?? 0) < want) {
        this.repeats.set(bit, (this.repeats.get(bit) ?? 0) + 1);
        this.key(bit + 1, true);
      }
    }
  }

  /** One key event, as the app's handlers take it (only what the tests and the demo need). */
  key(code: number, down: boolean): void {
    this.keyEvents.push([code, down ? "down" : "up"]);
    if (!down) return this.tellKey(code, false);
    if (code === KEYS.SONG) this.writeRam(CUR_PLAYER, this.read(SONG_MGR, 4));
    else if (code === KEYS.PLAY) this.setRunning(!this.running()); // PLAY (PAUSE): play, pause
    else if (code === KEYS.STOP) this.setRunning(false);
    else if (LAYER_KEYS.has(code)) {
      const layer = LAYER_KEYS.get(code) as number;
      if (this.isDown(KEYS.MUTE!)) this.ram[MUTES + layer] = (this.ram[MUTES + layer] as number) ^ 1; // MUTE held: mute toggles
      else this.ram[SETUP_BASE] = layer; // else the layer is selected
    } else if (AUTO_REPEAT.has(code) && this.isDown(KEYS.TAP!)) {
      this.tempo += code === KEYS.INC || code === KEYS.PAGE_RIGHT ? 1 : -1;
    } else if (code === KEYS.REC && this.isDown(code)) {
      this.recReady = !this.recReady; // REC acts only with its own bit held
    } else if (code === KEYS.PATPLAY) {
      this.patternPlay = !this.patternPlay;
    }
    this.show();
    this.tellKey(code, down);
  }

  private tellKey(code: number, down: boolean): void {
    for (const fn of this.keyListeners) {
      try {
        fn(code, down);
      } catch {
        // a listener's failure is the page's, not the unit's
      }
    }
  }

  /** A poke into the key block: only idle bytes 0-5 are the host's, and only with the waits kept. */
  private keyPoke(a: number, data: ArrayLike<number>): void {
    const now = this.keyNow();
    for (let i = 0; i < data.length; i++) {
      const at = a + i;
      const b = data[i] as number;
      if (!(IDLE <= at && at < IDLE + ROWS)) {
        const what =
          at < IDLE ? "the raw rows (the scan interrupt's)" : at < BITMAP ? "idle byte 6-7 (footswitch / 00)" : at < REPORTED ? "the held bitmap" : "the last-reported state";
        this.break(`poke 0x${at.toString(16)}: ${what}; only idle bytes 0-5 are pressed`, false);
        continue;
      }
      const old = this.ram[at] as number;
      if (b === old) continue;
      if (this.idleChange) {
        const [t, kind] = this.idleChange;
        const need = kind === "down" ? MIN_AFTER_DOWN : MIN_AFTER_UP;
        if (now - t < need - 1e-9) {
          this.break(`idle byte 0x${at.toString(16)} changed ${(1000 * (now - t)).toFixed(1)} ms after a key went ${kind} (at least ${(need * 1000).toFixed(0)} ms)`, false);
        }
      }
      this.scan();
      for (let c = 0; c < 8; c++) if (((old ^ b) >> c) & 1) this.since.set((at - IDLE) * 8 + c, now);
      this.idleChange = [now, (b & ~old & 0xff) === 0 && old & ~b ? "down" : "up"];
    }
    // the Demo unit's main loop keeps running between messages: the events come when they would on a unit
    if (this.realtime) for (const t of [5, 40]) setTimeout(() => this.scan(), t);
  }

  /** d0 of a monitor `call`, or null when the unit stops answering. */
  callOp(target: number): number | null {
    if (target === SAVE_SETUP) {
      for (const name of Object.keys(LAYERS) as Layer[]) this.stored[name] = this.ram[channelAddr(name)] as number;
      return 0;
    }
    if (target !== FW_CODE && target !== FW_CODE_V2) return this.calls.get(target) ?? 0;
    if (!this.wedged) {
      const c = this.u32(FW_PARAMS);
      const nth = this.opCounts.get(c) ?? 0;
      this.opCounts.set(c, nth + 1);
      if (this.noteBeforeOps.some(([o, k]) => o === c && k === nth)) this.relatch(this.noteBank);
    }
    const code0 = target === FW_CODE ? FLASHWRITE : FLASHWRITE_V2;
    const loaded = this.ram.subarray(target, target + code0.length);
    if (!loaded.every((b, i) => b === code0[i])) {
      this.break("called the stub before it was loaded: the unit crashes", true);
      return null;
    }
    const code = this.u32(FW_PARAMS);
    const off = this.u32(FW_PARAMS + 4);
    const src = this.u32(FW_PARAMS + 8);
    const n = this.u32(FW_PARAMS + 12);
    this.clock.advance(this.opSeconds[code] ?? 0);
    return target === FW_CODE ? runStubOp(this, code, off, src, n) : runStubV2Op(this, code, off, src, n);
  }
}
