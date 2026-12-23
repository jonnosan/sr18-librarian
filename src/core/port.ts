/**
 * The MIDI transport the SR-18 code runs over: a Port sends one message and receives one whole message at a time,
 * as jtx-remote's Python Port does (`send(bytes)`, `recv(timeout)`), but async and in milliseconds.
 *
 * - `WebMidiPort` runs over the browser's Web MIDI (`requestMIDIAccess({sysex: true})`), with the input and output
 *   chosen separately (many interfaces name the two sides differently).
 * - Incoming bytes go through a `MidiReassembler`: real-time bytes (F8-FF) are dropped, also inside a SysEx;
 *   SysEx split across several events is joined; bytes before an F0 and a SysEx cut short by another status
 *   byte are dropped and counted.
 * - `pacedSend` schedules a long stream with timestamps, never more than about a second ahead, so a cancel can stop it.
 *   Its waits (and `sleep`, and `recv`'s timeout) run on the timer worker (timer.ts), so a hidden tab keeps the pace.
 * - The simulator (src/sim) is a Port too: the "Demo unit".
 */

import { later } from "./timer";
import { portTap, type MidiTap } from "./miditap";

export type Bytes = Uint8Array;

export interface Port {
  /** A short name for the screen. */
  readonly label: string;
  send(msg: ArrayLike<number>): void;
  /** One whole received message, or null if none arrives within `ms`. Rejects if `signal` aborts. */
  recv(ms: number, signal?: AbortSignal): Promise<Bytes | null>;
  /** Throw away everything received and not yet read. */
  drain(): void;
  /** Every message as it arrives (for the cable test and the user-memory capture); returns an unsubscribe. */
  listen(fn: (msg: Bytes) => void): () => void;
  close(): void;
}

// ---- reassembly ------------------------------------------------------------------------------------------------
function dataBytesFor(status: number): number {
  if (status >= 0x80 && status < 0xc0) return 2;
  if (status < 0xe0) return 1; // C0-DF: program change, channel pressure
  if (status < 0xf0) return 2; // E0-EF: pitch bend
  if (status === 0xf1 || status === 0xf3) return 1;
  if (status === 0xf2) return 2;
  return 0; // F4, F5 (undefined), F6 tune request
}

/**
 * Turns the byte stream (in whatever events the browser delivers it) into whole messages. SysEx is emitted with
 * its F0 and F7; channel messages whole, running status expanded; real-time bytes are dropped wherever they are.
 */
export class MidiReassembler {
  /** Bytes thrown away: junk before a status byte, SysEx cut short, a lone F7. */
  dropped = 0;
  /** Real-time bytes stripped (F8-FF), inside or outside a SysEx. */
  realtime = 0;
  private sysex: number[] | null = null;
  private msg: number[] | null = null;
  private need = 0;
  private running = 0;

  constructor(
    private readonly emit: (msg: Bytes) => void,
    private readonly maxSysex = 1 << 20,
  ) {}

  push(data: ArrayLike<number>): void {
    for (let i = 0; i < data.length; i++) this.byte((data[i] as number) & 0xff);
  }

  reset(): void {
    if (this.sysex) this.dropped += this.sysex.length;
    if (this.msg) this.dropped += this.msg.length;
    this.sysex = this.msg = null;
    this.running = 0;
  }

  private byte(b: number): void {
    if (b >= 0xf8) {
      this.realtime++;
      return;
    }
    if (b === 0xf0) {
      this.abandon();
      this.sysex = [0xf0];
      this.running = 0;
      return;
    }
    if (b === 0xf7) {
      if (this.sysex) {
        this.sysex.push(0xf7);
        const m = Uint8Array.from(this.sysex);
        this.sysex = null;
        this.emit(m);
      } else {
        this.abandon();
        this.dropped++;
      }
      return;
    }
    if (b >= 0x80) {
      this.abandon();
      this.running = b < 0xf0 ? b : 0;
      this.start(b);
      return;
    }
    // a data byte
    if (this.sysex) {
      if (this.sysex.length >= this.maxSysex) {
        this.dropped += this.sysex.length + 1;
        this.sysex = null;
      } else this.sysex.push(b);
      return;
    }
    if (this.msg) {
      this.msg.push(b);
      if (--this.need === 0) this.finish();
      return;
    }
    if (this.running) {
      this.start(this.running);
      this.byte(b);
      return;
    }
    this.dropped++;
  }

  private start(status: number): void {
    this.msg = [status];
    this.need = dataBytesFor(status);
    if (this.need === 0) this.finish();
  }

  private finish(): void {
    const m = Uint8Array.from(this.msg ?? []);
    this.msg = null;
    this.emit(m);
  }

  private abandon(): void {
    if (this.sysex) {
      this.dropped += this.sysex.length;
      this.sysex = null;
    }
    if (this.msg) {
      this.dropped += this.msg.length;
      this.msg = null;
    }
  }
}

// ---- a queue with timed receive -------------------------------------------------------------------------------
export function abortError(signal?: AbortSignal): unknown {
  return signal?.reason ?? new DOMException("Aborted", "AbortError");
}

/**
 * Resolve after `ms` (or reject when `signal` aborts). The timer runs in the timer worker where there is one
 * (timer.ts), so it keeps time while the tab is hidden.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const cancel = later(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      cancel();
      reject(abortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** The receive side shared by real ports: whole messages queue up; `recv` waits for one with a timeout. */
export class QueuePort {
  private q: Bytes[] = [];
  private wake: (() => void) | null = null;
  private listeners = new Set<(m: Bytes) => void>();

  constructor(private readonly maxQueue = 4096) {}

  deliver(m: Bytes): void {
    for (const fn of this.listeners) {
      try {
        fn(m);
      } catch {
        /* a listener's bug must not stop reception */
      }
    }
    this.q.push(m);
    if (this.q.length > this.maxQueue) this.q.shift();
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  async recv(ms: number, signal?: AbortSignal): Promise<Bytes | null> {
    if (signal?.aborted) throw abortError(signal);
    const now = this.q.shift();
    if (now) return now;
    if (ms <= 0) return null;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        cancel();
        signal?.removeEventListener("abort", onAbort);
        if (this.wake === done) this.wake = null;
      };
      const done = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(abortError(signal));
      };
      // `cancel` is read only after this line has run: a timer never fires synchronously.
      const cancel = later(done, ms);
      this.wake = done;
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    return this.q.shift() ?? null;
  }

  drain(): void {
    this.q.length = 0;
  }

  listen(fn: (m: Bytes) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

// ---- Web MIDI --------------------------------------------------------------------------------------------------
export interface PortChoice {
  id: string;
  name: string;
}

export type MidiSupport = { ok: true } | { ok: false; reason: "no-webmidi" | "safari" | "insecure" };

/** Can this browser do Web MIDI with SysEx at all? (Safari has no Web MIDI; Firefox asks for a site permission.) */
export function midiSupport(nav: Navigator = navigator, secure = globalThis.isSecureContext): MidiSupport {
  const ua = nav.userAgent || "";
  const safari = /Safari\//.test(ua) && !/(Chrome|Chromium|Edg|OPR|Firefox|FxiOS|CriOS)\//.test(ua);
  if (typeof nav.requestMIDIAccess !== "function") return { ok: false, reason: safari ? "safari" : "no-webmidi" };
  if (safari) return { ok: false, reason: "safari" };
  if (secure === false) return { ok: false, reason: "insecure" };
  return { ok: true };
}

export async function openMidi(nav: Navigator = navigator): Promise<MIDIAccess> {
  return nav.requestMIDIAccess({ sysex: true });
}

/** The ports there now. A port the browser still lists as "disconnected" (Chrome keeps unplugged ones) is left out. */
export function listPorts(access: MIDIAccess): { inputs: PortChoice[]; outputs: PortChoice[] } {
  const inputs: PortChoice[] = [];
  const outputs: PortChoice[] = [];
  access.inputs.forEach((p) => p.state !== "disconnected" && inputs.push({ id: p.id, name: p.name ?? p.id }));
  access.outputs.forEach((p) => p.state !== "disconnected" && outputs.push({ id: p.id, name: p.name ?? p.id }));
  return { inputs, outputs };
}

/**
 * The port to stay on after the list changed: the chosen id if it is there, else the one port with exactly the
 * chosen name that has appeared since the chosen one was last listed (the same device back with a new id), else the
 * chosen id still (shown as unplugged). `before` holds the ids listed while the chosen port was there: a port among
 * them is another device that was there all along (a second interface with the same name), never taken for it.
 * Never another port: the page never changes port by itself, and never picks one for the user.
 */
export function samePort(list: PortChoice[], id: string, name: string, before: ReadonlySet<string> = new Set()): string {
  if (!id || list.some((p) => p.id === id)) return id;
  const named = list.filter((p) => p.name === name && !before.has(p.id));
  return named.length === 1 ? (named[0] as PortChoice).id : id;
}

export class WebMidiPort extends QueuePort implements Port {
  readonly label: string;
  readonly reassembler: MidiReassembler;
  private readonly onMessage: (e: MIDIMessageEvent) => void;

  constructor(
    readonly input: MIDIInput,
    readonly output: MIDIOutput,
    /** Where every message in and out is reported (the MIDI log). */
    readonly tap: MidiTap = portTap,
  ) {
    super();
    this.label = input.name === output.name ? (input.name ?? "MIDI") : `${input.name} / ${output.name}`;
    this.reassembler = new MidiReassembler((m) => this.deliver(m));
    this.onMessage = (e) => {
      if (!e.data) return;
      this.tap.emit("in", e.data);
      this.reassembler.push(e.data);
    };
    input.addEventListener("midimessage", this.onMessage as EventListener);
  }

  static async open(access: MIDIAccess, inId: string, outId: string): Promise<WebMidiPort> {
    const input = access.inputs.get(inId);
    const output = access.outputs.get(outId);
    if (!input || !output) throw new Error("that MIDI port has gone; pick again");
    await Promise.all([input.open(), output.open()]);
    return new WebMidiPort(input, output);
  }

  send(msg: ArrayLike<number>): void {
    const m = Array.from(msg);
    this.tap.emit("out", m);
    this.output.send(m);
  }

  /** The output for timestamped sends (the paced streams), each message reported to the tap as it is handed over. */
  timed(): TimedOutput {
    const out = this.output;
    return {
      send: (data, ts) => {
        this.tap.emit("out", data);
        out.send(data, ts);
      },
      clear: typeof (out as { clear?: unknown }).clear === "function" ? () => (out as unknown as { clear(): void }).clear() : undefined,
    };
  }

  close(): void {
    this.input.removeEventListener("midimessage", this.onMessage as EventListener);
    this.reassembler.reset();
    this.drain();
  }
}

// ---- paced sending ---------------------------------------------------------------------------------------------
export interface TimedOutput {
  send(data: number[] | Uint8Array, timestamp?: number): void;
  clear?(): void;
}

export interface PaceOptions {
  /** Line rate: DIN MIDI is 31250 baud, 10 bits a byte. */
  bytesPerSecond?: number;
  /** Extra time after each message (the boot loader's own processing). */
  gapMs?: number;
  /** Never schedule more than this far ahead, so a cancel takes effect within it. */
  aheadMs?: number;
  /** The wait after each message (ms), in place of its line time plus `gapMs` (the boot loader's pacing). */
  delaysMs?: number[];
  signal?: AbortSignal;
  onProgress?: (sent: number, total: number) => void;
  now?: () => number;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Send `msgs` with timestamps (`output.send(msg, ts)`), each at line rate after the one before (or `delaysMs[i]`
 * after it), scheduling at most `aheadMs` into the future. On abort it stops scheduling, calls `output.clear()`
 * (drops what is queued in the browser where there is one: Chrome has none, so up to `aheadMs` of messages still
 * go out), waits until the last message handed over and its wait have passed, and rejects. Resolves when the last
 * message's time and its wait have passed. The default wait is `sleep`, which runs on the timer worker, so a hidden
 * tab keeps the schedule; a late timer all the same (no worker, a busy page, a machine that slept) never bunches
 * messages: each goes at max(now, the previous one's time + its wait).
 */
export async function pacedSend(output: TimedOutput, msgs: ArrayLike<number>[], opts: PaceOptions = {}): Promise<void> {
  const bps = opts.bytesPerSecond ?? 3125;
  const gap = opts.gapMs ?? 0;
  const ahead = opts.aheadMs ?? 1000;
  const now = opts.now ?? (() => performance.now());
  const wait = opts.wait ?? sleep;
  const { signal } = opts;
  let t = now();
  try {
    for (let i = 0; i < msgs.length; i++) {
      signal?.throwIfAborted();
      const m = msgs[i] as ArrayLike<number>;
      let lead = t - now();
      if (lead > ahead) {
        await wait(lead - ahead, signal);
        lead = t - now();
      }
      const ts = Math.max(t, now());
      output.send(Array.from(m), ts);
      t = ts + (opts.delaysMs ? (opts.delaysMs[i] ?? 0) : (m.length * 1000) / bps + gap);
      opts.onProgress?.(i + 1, msgs.length);
    }
    const left = t - now();
    if (left > 0) await wait(left, signal);
  } catch (e) {
    output.clear?.();
    // What was handed over still goes out where the browser cannot take it back (Chrome has no clear()), up to
    // `aheadMs` of it: settle only once the line is quiet, so nothing sent next (a resend, a ping) can land on the
    // wire among the tail of this stream.
    const quiet = t - now();
    if (quiet > 0) await wait(quiet).catch(() => undefined);
    throw e;
  }
}

/**
 * Wrap `out` to measure how far the stream fell behind its plan: message k is planned at the first message's time
 * plus the waits before it (`waitsS`, seconds, divided by `speed`). A late timer pushes every later message back,
 * so the largest lag seen is how much the gaps grew in all. Measured, not assumed: whether a hidden tab kept its
 * timing depends on the browser (the timer worker keeps it in Chrome). For `LoaderSend`'s hidden-tab note.
 */
export function lagMeter(out: TimedOutput, waitsS: number[], speed: number): { output: TimedOutput; lagMs: () => number } {
  let k = 0;
  let first = 0;
  let planned = 0;
  let lag = 0;
  return {
    output: {
      send(data, ts) {
        const at = ts ?? performance.now();
        if (k === 0) first = at;
        lag = Math.max(lag, at - (first + planned));
        planned += ((waitsS[k] ?? 0) * 1000) / speed;
        k++;
        out.send(data, ts);
      },
      clear: out.clear ? () => out.clear?.() : undefined,
    },
    lagMs: () => lag,
  };
}
