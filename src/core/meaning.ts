/**
 * What a MIDI message means, in words, for the MIDI log: the V2.07 monitor's ping, peek, poke and call (with the
 * address, the length and what lives there; the writer's parameters as the op they ask for, a key as its name),
 * peek replies with their printable text, boot-loader blocks as their load address, the user-memory dump's packets,
 * notes, controllers and transport. Anything else is "unknown", never nothing.
 *
 * - `group` names the bulk a message belongs to (the Remote panel's reads, a sound-ROM read, loading the writer, a
 *   firmware stream...): the log folds each into one counting line.
 * - `hidden` messages carry file or firmware contents (boot-loader blocks, user-memory blocks): the log shows their
 *   header bytes and length only, never the rest.
 * - The decoder keeps one thing between messages: the writer's last parameters, so the call that runs them can say
 *   what it does ("run the writer: key-down MUTE").
 */
import type { Describe } from "jtx-panel-kit/core/log";
import { CALL, ERROR, PEEK, PING, POKE, REPLY, fromNibbles, fromV7, parse } from "./wire";
import { BITMAP, IDLE, MUTES } from "../write/keys";
import { FLASH_BANK_BYTES, FLASH_BANK_LATCH, FLASH_WINDOW, PRODUCT_BYTE, SAVE_SETUP, SETUP_BASE, channelAddr } from "./monitor";
import {
  BROADCAST,
  CONTINUE,
  FLASHWRITE,
  FLASHWRITE_V2,
  FW_CODE,
  FW_CODE_V2,
  FW_PARAMS,
  FW_PARAMS_END,
  KEY_DOWN,
  KEY_NAMES,
  KEY_UP,
  LOCATE,
  RUNNING,
  SCREEN,
  STAGING_HI,
  STAGING_LO,
  START,
  STOP,
} from "../write/stub";
import { readU32le } from "./wire";
import { BLINK as DISPLAY_BLINK, LEDS as DISPLAY_LEDS, LED_COUNT, WORDS as DISPLAY_WORDS } from "../write/display";

export type Group = "poll" | "rom" | "writer-load" | "staging" | "writer" | "loader" | "usermem" | "clock" | "sensing";

/** One line's name for each bulk, as the log's counting line says it. */
export const GROUP_NAMES: Record<Group, string> = {
  poll: "the Panel's screen, lights and run-flag reads",
  rom: "sound-ROM reads (bank latch and peeks)",
  "writer-load": "loading the writer into the unit's RAM",
  staging: "data into the staging buffer",
  writer: "writer ops (erase, program, hash, serial flash)",
  loader: "boot-loader blocks (a firmware update or a recovery)",
  usermem: "user-memory blocks",
  clock: "MIDI clock",
  sensing: "active sensing",
};

export interface Meaning {
  text: string;
  group?: Group;
  /** Show only this many leading bytes (the header): the rest is file or firmware contents. */
  hidden?: number;
}

const hx = (n: number, w = 0) => "0x" + (n >>> 0).toString(16).padStart(w, "0");

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** Note 60 is C4. */
export function noteName(n: number): string {
  return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}

/** Where an address is, in words (the panel's own places, the writer, the sound-ROM window), or "". */
export function placeOf(addr: number, length = 1): string {
  const within = (lo: number, hi: number) => addr >= lo && addr + Math.max(length, 1) <= hi;
  if (within(SCREEN, SCREEN + 24)) return "the screen";
  if (within(DISPLAY_WORDS, DISPLAY_WORDS + 32)) return "the screen's indicators and text";
  if (within(DISPLAY_BLINK, DISPLAY_BLINK + 4)) return "the screen's flashing segments";
  if (within(DISPLAY_LEDS, DISPLAY_LEDS + LED_COUNT)) return "the panel lights";
  if (within(RUNNING, RUNNING + 1)) return "the run flag";
  if (within(PRODUCT_BYTE, PRODUCT_BYTE + 1)) return "the product byte";
  if (within(FLASH_BANK_LATCH, FLASH_BANK_LATCH + 2)) return "the bank latch";
  if (within(FLASH_WINDOW, FLASH_WINDOW + FLASH_BANK_BYTES)) return "the sound-ROM window";
  if (within(FW_PARAMS, FW_PARAMS_END)) return "the writer's parameters";
  if (within(FW_CODE, FW_CODE + FLASHWRITE.length)) return "the writer (v1)";
  if (within(FW_CODE_V2, FW_CODE_V2 + FLASHWRITE_V2.length)) return "the writer (v2)";
  if (within(STAGING_LO, STAGING_HI)) return "the staging buffer";
  if (within(channelAddr("drums"), channelAddr("bass") + 16)) return "the Setup's layer bytes";
  if (within(IDLE, IDLE + 8)) return "the idle key bytes";
  if (within(BITMAP, BITMAP + 8)) return "the held-key bitmap";
  if (within(MUTES, MUTES + 3)) return "the layer mutes";
  if (within(SETUP_BASE, SETUP_BASE + 0x100)) return "the Setup";
  return "";
}

const CALL_NAMES = new Map<number, string>([
  [LOCATE, "the song's locate"],
  [START, "the song's start"],
  [STOP, "the song's stop"],
  [CONTINUE, "the song's continue"],
  [SAVE_SETUP, "save the Setup"],
]);

const OP_NAMES = new Map<number, string>([
  [0, "erase a sector"],
  [3, "program from the buffer"],
  [4, "copy"],
  [5, "hash"],
  [6, "write the user memory"],
  [7, "read the user memory"],
  [8, "call"],
  [9, "hash the NOR"],
  [0x7e, "the writer's version"],
  [0x7f, "nothing (a no-op)"],
]);

function printable(data: ArrayLike<number>, max = 24): string {
  let s = "";
  for (let i = 0; i < data.length && s.length < max; i++) {
    const c = data[i] as number;
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : "·";
  }
  return s;
}

/** The writer's four parameters as words: "key-down MUTE (48)", "erase a sector 0xa0000". */
function opWords(code: number, off: number, src: number, n: number): { text: string; key: boolean } {
  if (code === 8 && off === BROADCAST && (src === KEY_DOWN || src === KEY_UP)) {
    return { text: `${src === KEY_DOWN ? "key-down" : "key-up"} ${KEY_NAMES.get(n) ?? "unknown key"} (${n})`, key: true };
  }
  if (code === 8) return { text: `call ${hx(off)}${CALL_NAMES.has(off) ? ` (${CALL_NAMES.get(off)})` : ""}`, key: false };
  const name = OP_NAMES.get(code);
  return { text: name ? `${name} at ${hx(off)}, ${n} bytes` : `op ${code} (unknown)`, key: false };
}

export class MidiDecoder {
  /** What the writer's parameters last asked for, for the call that runs them. */
  private lastOp: { text: string; key: boolean } | null = null;
  /** The last call was a key's: its reply is shown on its own line, not folded into the writer ops. */
  private lastCallKey = false;

  reset(): void {
    this.lastOp = null;
    this.lastCallKey = false;
  }

  decode(dir: "in" | "out", m: Uint8Array): Meaning {
    if (m.length === 0) return { text: "empty (unknown)" };
    const s = m[0] as number;
    if (s === 0xf0) return this.sysex(dir, m);
    if (s >= 0xf8) return realtime(s);
    if (s >= 0xf0) return system(s, m);
    if (s >= 0x80) return channel(m);
    return { text: "data bytes with no status (unknown)" };
  }

  private sysex(dir: "in" | "out", m: Uint8Array): Meaning {
    if (m[m.length - 1] !== 0xf7) return { text: `part of a SysEx, ${m.length} bytes (unknown)` };
    const p = parse(m);
    if (p) return this.monitor(dir, p.op, p.payload);
    const alesis = m.length > 5 && m[1] === 0 && m[2] === 0 && m[3] === 0x0e && m[4] === 0x2d;
    if (alesis) {
      const cmd = m[5] as number;
      if (cmd === 0x03) {
        return { text: `boot-loader block, ${m.length} bytes${loaderAddr(m)}`, group: "loader", hidden: 6 };
      }
      if (cmd === 0x04) return { text: `user-memory dump header: "${printable(m.subarray(6, -1), 32)}"`, hidden: 6 };
      if (cmd === 0x05) return { text: `user-memory block, ${m.length} bytes`, group: "usermem", hidden: 6 };
      if (cmd === 0x06) return { text: "user-memory dump end", hidden: 6 };
      return { text: `Alesis SR-18 SysEx, command ${hx(cmd, 2)} (unknown)`, hidden: 7 };
    }
    if (m[1] === 0x7d && m[2] === 0x53 && m[3] === 0x52 && m[4] === 0x31 && m[5] === 0x38) {
      return { text: "the page's cable test message (it comes back only through MIDI THRU)" };
    }
    if (m[1] === 0x7e || m[1] === 0x7f) return { text: `universal SysEx, ${m.length} bytes (unknown)`, hidden: 6 };
    return { text: `SysEx, manufacturer ${hx(m[1] as number, 2)}, ${m.length} bytes (unknown)`, hidden: 6 };
  }

  private monitor(dir: "in" | "out", op: number, pl: number[]): Meaning {
    if (op === PING) return { text: "ping (is V2.07 there?)" };
    if (op === (PING | REPLY)) {
      return { text: pl.length >= 2 ? `ping reply: V2.07 monitor (${pl[0]},${pl[1]})` : "ping reply, too short (unknown)" };
    }
    if (op === ERROR) return { text: `monitor refused op ${pl.length ? hx(pl[0] as number, 2) : "?"}` };
    if (op === PEEK && pl.length >= 7) {
      const a = fromV7(pl.slice(0, 5));
      const n = fromV7(pl.slice(5, 7));
      const where = placeOf(a, n);
      return { text: `peek ${hx(a, 8)}, ${n} byte${n === 1 ? "" : "s"}${where ? `: read ${where}` : ""}`, group: groupOf(where) };
    }
    if (op === (PEEK | REPLY) && pl.length >= 7) {
      const a = fromV7(pl.slice(0, 5));
      const n = fromV7(pl.slice(5, 7));
      const data = fromNibbles(pl.slice(7));
      const where = placeOf(a, n);
      const group = groupOf(where);
      if (where === "the screen") return { text: `peek reply: the screen reads "${printable(data, 24).replace(/·/g, " ").trimEnd()}"`, group };
      if (where === "the run flag") return { text: `peek reply: the run flag says ${data[0] ? "playing" : "stopped"}`, group };
      if (where === "the screen's indicators and text") return { text: `peek reply: the screen's indicators and text "${printable(data.slice(8), 24).replace(/·/g, " ").trimEnd()}"`, group };
      if (where === "the screen's flashing segments" || where === "the panel lights") return { text: `peek reply: ${where}, ${data.length} byte${data.length === 1 ? "" : "s"}`, group };
      if (where === "the product byte") return { text: `peek reply: the product byte is ${data[0]} (${data[0] === 0 ? "SR-18" : data[0] === 1 ? "XR20" : "unknown"})` };
      // What came back from the sound ROM, the staging buffer (the user memory and NOR copied there) or anywhere the
      // page has no name for is contents: its address and length only, never its bytes or their text.
      if (contentsAt(where)) {
        return { text: `peek reply ${hx(a, 8)}, ${data.length} byte${data.length === 1 ? "" : "s"}${where ? ` (${where})` : ""}`, group, hidden: MON_HEAD };
      }
      return { text: `peek reply ${hx(a, 8)}, ${data.length} byte${data.length === 1 ? "" : "s"} (${where}) "${printable(data, 24)}"`, group };
    }
    if (op === POKE && pl.length >= 7) {
      const a = fromV7(pl.slice(0, 5));
      const n = fromV7(pl.slice(5, 7));
      const data = fromNibbles(pl.slice(7));
      const where = placeOf(a, n);
      if (where === "the writer's parameters" && a === FW_PARAMS && data.length >= 16) {
        const w = opWords(readU32le(data, 0), readU32le(data, 4), readU32le(data, 8), readU32le(data, 12));
        this.lastOp = w;
        return { text: `poke the writer's parameters: ${w.text}`, group: w.key ? undefined : "writer" };
      }
      if (where === "the bank latch" && data.length >= 2) {
        const bank = ((data[0] as number) | ((data[1] as number) << 8)) >> 8;
        return { text: `poke the bank latch: show sound-ROM bank ${bank}`, group: "rom" };
      }
      if (where === "the idle key bytes" && data.length === 1) {
        // which keys this row's byte says are held (a cleared bit is a held key)
        const row = a - IDLE;
        const held = [0, 1, 2, 3, 4, 5, 6, 7].filter((c) => !(((data[0] as number) >> c) & 1)).map((c) => KEY_NAMES.get(row * 8 + c + 1) ?? `key ${row * 8 + c + 1}`);
        return { text: `poke ${hx(a, 8)} (the idle key bytes, row ${row}) = ${hx(data[0] as number, 2)}: ${held.length ? `${held.join(" + ")} held` : "no key held"}` };
      }
      // a file's or the firmware's bytes going into the staging buffer: address and length only
      return { text: `poke ${hx(a, 8)}, ${n} byte${n === 1 ? "" : "s"}${where ? ` into ${where}` : ""}`, group: groupOf(where), hidden: contentsAt(where) ? MON_HEAD : undefined };
    }
    if (op === (POKE | REPLY) && pl.length >= 5) {
      const a = fromV7(pl.slice(0, 5));
      const where = placeOf(a);
      const group = where === "the writer's parameters" ? (this.lastOp?.key ? undefined : "writer") : groupOf(where);
      return { text: `poke reply ${hx(a, 8)}${where ? ` (${where})` : ""}: stored, sum ${hx(pl[5] ?? 0, 2)}`, group };
    }
    if (op === CALL && pl.length >= 5) {
      const t = fromV7(pl.slice(0, 5));
      if (t === FW_CODE || t === FW_CODE_V2) {
        const w = this.lastOp;
        this.lastCallKey = !!w?.key;
        return { text: `call ${hx(t, 8)}: run the writer${w ? ` (${w.text})` : ""}`, group: w?.key ? undefined : "writer" };
      }
      this.lastCallKey = false;
      return { text: `call ${hx(t, 8)}${CALL_NAMES.has(t) ? `: ${CALL_NAMES.get(t)}` : ""}` };
    }
    if (op === (CALL | REPLY) && pl.length >= 5) {
      const d0 = fromV7(pl.slice(0, 5));
      const key = this.lastCallKey;
      this.lastCallKey = false;
      return { text: `call reply: d0 = ${hx(d0)}`, group: key ? undefined : "writer" };
    }
    return { text: `monitor op ${hx(op, 2)}, ${dir === "out" ? "to" : "from"} the unit (unknown)` };
  }
}

/** A monitor peek reply's or poke's header: F0, the 4 header bytes, 08, the op, the address (5) and the length (2). */
const MON_HEAD = 14;

/** Places whose bytes are contents (sounds, the user memory, file blocks), never shown in the log. */
function contentsAt(where: string): boolean {
  return where === "" || where === "the sound-ROM window" || where === "the staging buffer";
}

function groupOf(where: string): Group | undefined {
  if (where === "the screen" || where === "the run flag" || where === "the screen's indicators and text" || where === "the screen's flashing segments" || where === "the panel lights") return "poll";
  if (where === "the sound-ROM window" || where === "the bank latch") return "rom";
  if (where === "the writer (v1)" || where === "the writer (v2)") return "writer-load";
  if (where === "the staging buffer") return "staging";
  return undefined;
}

/** A boot-loader block's load address, from its packed trailer (never its image bytes). */
function loaderAddr(m: Uint8Array): string {
  // the raw block is packed MSB first, 7 bits a wire byte; its address sits after the image bytes
  const packed = m.subarray(6, -1);
  const bits = packed.length * 7;
  const rawLen = Math.floor(bits / 8);
  if (rawLen < 11) return "";
  const at = rawLen - 11; // the trailer: address u32 LE, 5 zero bytes, 0x05, XOR
  const byteAt = (i: number) => {
    let v = 0;
    for (let b = 0; b < 8; b++) {
      const bit = i * 8 + b;
      const w = packed[Math.floor(bit / 7)] as number;
      v = (v << 1) | ((w >> (6 - (bit % 7))) & 1);
    }
    return v;
  };
  const addr = (byteAt(at) | (byteAt(at + 1) << 8) | (byteAt(at + 2) << 16) | (byteAt(at + 3) << 24)) >>> 0;
  return `, loads at ${hx(addr, 8)}`;
}

function realtime(s: number): Meaning {
  switch (s) {
    case 0xf8:
      return { text: "clock", group: "clock" };
    case 0xfa:
      return { text: "start" };
    case 0xfb:
      return { text: "continue" };
    case 0xfc:
      return { text: "stop" };
    case 0xfe:
      return { text: "active sensing", group: "sensing" };
    case 0xff:
      return { text: "reset" };
    default:
      return { text: `real-time ${hx(s, 2)} (unknown)` };
  }
}

function system(s: number, m: Uint8Array): Meaning {
  if (s === 0xf2 && m.length >= 3) return { text: `song position ${(m[1] as number) | ((m[2] as number) << 7)}` };
  if (s === 0xf3 && m.length >= 2) return { text: `song select ${m[1]}` };
  if (s === 0xf1) return { text: "MIDI time code quarter frame" };
  if (s === 0xf6) return { text: "tune request" };
  if (s === 0xf7) return { text: "a lone end of SysEx (unknown)" };
  return { text: `system ${hx(s, 2)} (unknown)` };
}

function channel(m: Uint8Array): Meaning {
  const s = m[0] as number;
  const ch = (s & 0x0f) + 1;
  const a = m[1] ?? 0;
  const b = m[2] ?? 0;
  switch (s & 0xf0) {
    case 0x90:
      return b ? { text: `note on, channel ${ch}: note ${a} (${noteName(a)}), velocity ${b}` } : { text: `note off, channel ${ch}: note ${a} (${noteName(a)})` };
    case 0x80:
      return { text: `note off, channel ${ch}: note ${a} (${noteName(a)})` };
    case 0xa0:
      return { text: `key pressure, channel ${ch}: note ${a} (${noteName(a)}), ${b}` };
    case 0xb0:
      return { text: `control change, channel ${ch}: controller ${a} = ${b}` };
    case 0xc0:
      return { text: `program change, channel ${ch}: program ${a + 1}` };
    case 0xd0:
      return { text: `channel pressure, channel ${ch}: ${a}` };
    case 0xe0:
      return { text: `pitch bend, channel ${ch}: ${((b << 7) | a) - 8192}` };
    default:
      return { text: "unknown" };
  }
}

/** For the kit's log: the panel's reads are its regular polling, any other bulk one counting line, and file or firmware contents only their header. */
export function describer(): Describe {
  const d = new MidiDecoder();
  return (dir, m) => {
    const { text, group, hidden } = d.decode(dir, m);
    return {
      text,
      ...(group === "poll" ? { poll: true } : group ? { group: GROUP_NAMES[group] } : {}),
      hidden: Math.min(hidden ?? KEEP, KEEP),
    };
  };
}
/** Of any message, no more of its bytes than this are kept: what is copied for a bug report never carries a file. */
const KEEP = 16;
