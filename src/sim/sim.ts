/**
 * A simulated SR-18 on the wire: a Port that answers the V2.07 monitor as the unit does. In the page it is the
 * "Demo unit"; in the tests the parity vectors replay jtx-remote's transcripts against it.
 *
 * Port of jtx-remote `jtxremote/devices/sr18_sim.py` (SimSR18), the parts milestone M1 needs: ping, peek, poke,
 * call, the NOR bank latch (a Note On re-latches it, as playing a sample does), a stock unit's silence, MIDI THRU
 * and duplicated replies, power cycles, and the rules the unit enforces by wedging. The RAM stub's ops are routed
 * to `stub.ts` (M2: hash and copy; M4 adds the writes). Powered on holding REC it is the boot loader instead
 * (Download Ready, M3): it takes firmware-update and recovery blocks (`src/loader/download.ts`'s format), hangs on
 * a bad one, and after a power cycle runs the app whose version string the NOR holds (`os: "auto"`).
 *
 * A peek reply carries no checksum, so a byte garbled on the line arrives as data: `garble(norOff)` flips one byte
 * of the next peek reply that covers that NOR offset (once), as a test of `dumpRom`'s on-unit check.
 *
 * Rules (strict: a broken rule throws SimRuleBroken; otherwise the sim wedges as the unit does and stops
 * replying until `powerCycle()`):
 * - a peek or poke of the Blackfin core MMRs (>= 0xFFE00000) halts the unit;
 * - a poke into 0x200210-0x20023F (live app code; measured) wedges it;
 * - the stub called before it is loaded crashes it;
 * - more than `run` (6) data pokes between two calls: recorded (thrown when strict), then the poke is stored and
 *   answered as the unit does; no wedge (the writer's policy, not a limit of the unit). Pokes of the stub's code
 *   and of the latch do not count.
 */
import type { Bytes, Port } from "../core/port";
import { sleep } from "../core/port";
import { CALL, ERROR, PEEK, PING, POKE, REPLY, frame, fromNibbles, fromV7, nibbles, parse, v7 } from "../core/wire";
import {
  CORE_MMR_LO,
  FLASH_BANK_BYTES,
  FLASH_BANK_LATCH,
  FLASH_NUM_BANKS,
  FLASH_WINDOW,
  LAYERS,
  SAVE_SETUP,
  channelAddr,
  type Layer,
} from "../core/monitor";
import { CUR_PLAYER, FILESYS_PTR, FLASHWRITE, FW_CODE, FW_PARAMS, RUN, RUNNING, SCREEN, SONG_MGR } from "../write/stub";
import { runStubOp } from "./stub";
import { readU32le } from "../core/wire";

export const NOR_BYTES = FLASH_NUM_BANKS * FLASH_BANK_BYTES; // 32 MB
export const SF_BYTES = 0x100000; // the serial flash (user memory), 1 MB
export const RAM_BYTES = 0x600000; // RAM modelled as bytes; above it, a sparse map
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

/** The 32 MB NOR, held sparsely: a bank nobody wrote reads as erased (0xFF). */
export class Nor {
  private banks: (Uint8Array | null)[] = new Array(FLASH_NUM_BANKS).fill(null);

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

  write(off: number, data: ArrayLike<number>): void {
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
}

export class SimSR18 implements Port {
  readonly label: string;
  readonly osSetting: "V2.07" | "1.02" | "auto";
  readonly nor = new Nor();
  sf: Uint8Array = new Uint8Array(SF_BYTES).fill(0xff);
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
  /** In Download Ready: "ready", or hung ("csum": a bad block; "overflow": a block over 192 bytes, counter 0k). */
  downloadState: "ready" | "csum" | "overflow" = "ready";
  /** The loader's kB counter, in bytes. */
  downloadBytes = 0;
  /** NOR offsets whose next peek reply is garbled (once each). */
  readonly garbles: number[] = [];
  private out: Bytes[] = [];
  private stored: Partial<Record<Layer, number>> = {};
  private readonly factory: Record<Layer, number> = { drums: 10, perc: 10, bass: 1 };
  private listeners = new Set<(m: Bytes) => void>();

  constructor(opts: SimOptions = {}) {
    this.osSetting = opts.os ?? "V2.07";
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
    const text = this.screenText.slice(0, 24).padEnd(24, " ");
    for (let i = 0; i < 24; i++) this.ram[SCREEN + i] = text.charCodeAt(i) & 0xff;
    for (const name of Object.keys(LAYERS) as Layer[]) {
      this.ram[channelAddr(name)] = this.stored[name] ?? this.factory[name];
    }
    this.mode = hold === "REC" ? "download" : "app";
    this.downloadState = "ready";
    this.downloadBytes = 0;
    if (this.osSetting === "auto") {
      const v = this.nor.read(VERSION_AT, 5);
      this.os = String.fromCharCode(...v) === "V2.07" ? "V2.07" : "1.02";
    } else this.os = this.osSetting;
  }

  /** Flip one byte of the next peek reply that covers NOR `norOff` (the NOR itself is unchanged). */
  garble(norOff: number): void {
    this.garbles.push(norOff);
  }

  /** What playing a sample does to the NOR latch. */
  relatch(bank: number): void {
    this.bank = bank;
  }

  // -- the Port
  send(msgIn: ArrayLike<number>): void {
    const msg = Uint8Array.from(msgIn);
    this.log("in", msg);
    this.clock.advance((msg.length * 10) / BAUD);
    if (this.thru) this.emit(msg);
    if (this.wedged) return;
    if (this.mode === "download") {
      this.download(msg);
      return;
    }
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

  close(): void {
    this.out = [];
  }

  // -- the boot loader (Download Ready)
  /**
   * One update / recovery block, as the loader takes it: checksum-gated (a bad one hangs it), the 128 KB sector
   * erased when the block starts on a sector boundary, then the bytes programmed. A block that runs into a new
   * sector part-way erases it too: inferred, not read from the loader.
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
    for (let b = Math.ceil(addr / SECTOR_BYTES) * SECTOR_BYTES; b < addr + dataLen; b += SECTOR_BYTES) {
      this.nor.write(b, erased); // a sector the block starts on or runs into
    }
    const end = Math.min(addr + dataLen, NOR_BYTES);
    if (end > addr) {
      const cur = this.nor.read(addr, end - addr);
      for (let i = 0; i < cur.length; i++) cur[i] = (cur[i] as number) & (raw[i] as number); // programming clears bits
      this.nor.write(addr, cur);
    }
    this.downloadBytes += dataLen;
  }

  /** What the unit's screen shows (the page's Demo unit card). */
  screen(): string {
    if (this.mode === "download") {
      if (this.downloadState === "csum") return "download csum!";
      if (this.downloadState === "overflow") return "Download 0k";
      return this.downloadBytes ? `Download ${Math.floor(this.downloadBytes / 1024)}k` : "Download Ready";
    }
    return this.os === "V2.07" ? `${this.screenText} (V2.07)` : `${this.screenText} (V1.02)`;
  }

  // -- for tests and the page
  running(): boolean {
    return this.ram[RUNNING] !== 0;
  }

  /** The panel's SEND OUT MIDI (System Setup page 17): the unit sends these messages out of its MIDI OUT. */
  sendOutMidi(messages: ArrayLike<number>[]): void {
    for (const m of messages) this.emit(Uint8Array.from(m));
  }

  writeNor(off: number, data: ArrayLike<number>): void {
    this.nor.write(off, data);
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
    const m = Uint8Array.from(frame(op, payload));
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
    const inStub = FW_CODE <= a && a + data.length <= FW_CODE + FLASHWRITE.length;
    if (!inStub && a !== FLASH_BANK_LATCH) {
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
  }

  /** d0 of a monitor `call`, or null when the unit stops answering. */
  callOp(target: number): number | null {
    if (target === SAVE_SETUP) {
      for (const name of Object.keys(LAYERS) as Layer[]) this.stored[name] = this.ram[channelAddr(name)] as number;
      return 0;
    }
    if (target !== FW_CODE) return this.calls.get(target) ?? 0;
    const loaded = this.ram.subarray(FW_CODE, FW_CODE + FLASHWRITE.length);
    if (!loaded.every((b, i) => b === FLASHWRITE[i])) {
      this.break("called the stub before it was loaded: the unit crashes", true);
      return null;
    }
    const code = this.u32(FW_PARAMS);
    const off = this.u32(FW_PARAMS + 4);
    const src = this.u32(FW_PARAMS + 8);
    const n = this.u32(FW_PARAMS + 12);
    this.clock.advance(this.opSeconds[code] ?? 0);
    return runStubOp(this, code, off, src, n);
  }
}
