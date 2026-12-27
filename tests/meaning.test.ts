/**
 * The MIDI log's parts: the meaning of each kind of message (the monitor's ops with what lives at the address, the
 * writer's parameters as the op and the key they ask for, peek replies with their text, boot-loader and user-memory
 * blocks without their contents, notes, controllers and transport, "unknown" for the rest), the log's folding of
 * bulk into counting lines, its 2 KB limit with the count of what went by, Pause, Clear and the text copy, and the
 * tap on both kinds of port (Web MIDI, every way a message leaves or arrives; the Demo unit).
 */
import { describe, expect, it } from "vitest";
import { MidiDecoder, noteName, placeOf } from "../src/core/meaning";
import { CALL, PEEK, PING, POKE, REPLY, ERROR, frame, nibbles, v7 } from "../src/core/wire";
import { FLASH_BANK_LATCH, FLASH_WINDOW, PRODUCT_BYTE } from "../src/core/monitor";
import { BROADCAST, FW_CODE, FW_PARAMS, KEY_DOWN, KEY_UP, KEYS, RUNNING, SCREEN, STAGING_LO } from "../src/write/stub";
import { u32le } from "../src/core/wire";

const u32sForTest = (...vs: number[]) => vs.flatMap((v) => u32le(v));
import { packBits, xor } from "../src/loader/download";
import { restoreMessages } from "../src/formats/sr18file";

const peek = (a: number, n: number) => Uint8Array.from(frame(PEEK, [...v7(a, 5), ...v7(n, 2)]));
const peekReply = (a: number, data: number[]) => Uint8Array.from(frame(PEEK | REPLY, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));
const poke = (a: number, data: number[]) => Uint8Array.from(frame(POKE, [...v7(a, 5), ...v7(data.length, 2), ...nibbles(data)]));
const pokeReply = (a: number, sum: number) => Uint8Array.from(frame(POKE | REPLY, [...v7(a, 5), sum]));
const call = (t: number) => Uint8Array.from(frame(CALL, v7(t, 5)));
const callReply = (d0: number) => Uint8Array.from(frame(CALL | REPLY, v7(d0, 5)));
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function loaderBlock(addr: number): Uint8Array {
  const raw = [...new Array(192).fill(0x5a), addr & 0xff, (addr >> 8) & 0xff, (addr >> 16) & 0xff, (addr >>> 24) & 0xff, 0, 0, 0, 0, 0, 0x05];
  raw.push(xor(raw));
  return Uint8Array.from([0xf0, 0x00, 0x00, 0x0e, 0x2d, 0x03, ...packBits(raw), 0xf7]);
}

describe("what each message means", () => {
  const d = () => new MidiDecoder();

  it("the monitor: ping, its reply, an error reply", () => {
    const x = d();
    expect(x.decode("out", Uint8Array.from(frame(PING)))).toEqual({ text: "ping (is V2.07 there?)" });
    expect(x.decode("in", Uint8Array.from(frame(PING | REPLY, [2, 77]))).text).toBe("ping reply: V2.07 monitor (2,77)");
    expect(x.decode("in", Uint8Array.from(frame(ERROR, [1]))).text).toBe("monitor refused op 0x01");
  });

  it("a poke of the idle key bytes says which keys it holds", () => {
    const x = d();
    expect(x.decode("out", poke(0x0042ef41, [0x7b])).text).toBe("poke 0x0042ef41 (the idle key bytes, row 5) = 0x7b: DRUM + MUTE held");
    expect(x.decode("out", poke(0x0042ef41, [0xff])).text).toBe("poke 0x0042ef41 (the idle key bytes, row 5) = 0xff: no key held");
    expect(placeOf(0x0042ef44, 1)).toBe("the held-key bitmap");
    expect(placeOf(0x0042ef00, 3)).toBe("the layer mutes");
  });

  it("peeks say where, replies give the screen's text, the run flag, the product byte", () => {
    const x = d();
    const p = x.decode("out", peek(SCREEN, 24));
    expect(p).toEqual({ text: "peek 0x0042eb30, 24 bytes: read the screen", group: "poll" });
    expect(x.decode("in", peekReply(SCREEN, [...ascii("PUMP00"), ...new Array(18).fill(0x20)]))).toEqual({
      text: 'peek reply: the screen reads "PUMP00"',
      group: "poll",
    });
    expect(x.decode("in", peekReply(RUNNING, [1])).text).toBe("peek reply: the run flag says playing");
    expect(x.decode("in", peekReply(PRODUCT_BYTE, [0])).text).toBe("peek reply: the product byte is 0 (SR-18)");
    // anything else: its printable text
    expect(x.decode("in", peekReply(0x1fd000, ascii("Hi\x01!"))).text).toBe('peek reply 0x001fd000, 4 bytes (the writer (v1)) "Hi·!"');
    // the sound ROM: a bulk, no text
    const rom = x.decode("in", peekReply(FLASH_WINDOW + 0x40, [1, 2, 3]));
    expect(rom.group).toBe("rom");
    expect(rom.text).toBe("peek reply 0x20000040, 3 bytes (the sound-ROM window)");
  });

  it("pokes: the writer's parameters as the op and key they ask for; the call that runs them says so too", () => {
    const x = d();
    expect(x.decode("out", poke(FW_PARAMS, u32sForTest(8, BROADCAST, KEY_DOWN, KEYS.MUTE!)))).toEqual({
      text: "poke the writer's parameters: key-down MUTE (48)",
      group: undefined,
    });
    expect(x.decode("in", pokeReply(FW_PARAMS, 0x12)).group).toBeUndefined(); // a key's: on its own line
    expect(x.decode("out", call(FW_CODE)).text).toBe("call 0x001fd000: run the writer (key-down MUTE (48))");
    expect(x.decode("in", callReply(0))).toEqual({ text: "call reply: d0 = 0x0", group: undefined });
    expect(x.decode("out", poke(FW_PARAMS, u32sForTest(8, BROADCAST, KEY_UP, KEYS.INC!))).text).toBe("poke the writer's parameters: key-up INC (16)");
    // a NOR op: folded into the writer ops, with its reply
    const erase = x.decode("out", poke(FW_PARAMS, u32sForTest(0, 0xa0000, 0, 0)));
    expect(erase).toEqual({ text: "poke the writer's parameters: erase a sector at 0xa0000, 0 bytes", group: "writer" });
    expect(x.decode("out", call(FW_CODE)).group).toBe("writer");
    expect(x.decode("in", callReply(0)).group).toBe("writer");
    expect(x.decode("out", poke(FLASH_BANK_LATCH, [0, 5]))).toEqual({ text: "poke the bank latch: show sound-ROM bank 5", group: "rom" });
    expect(x.decode("out", poke(FW_CODE, [1, 2, 3])).group).toBe("writer-load");
    expect(x.decode("out", poke(STAGING_LO + 0x100, [1])).group).toBe("staging");
  });

  it("boot-loader blocks: address and size, header bytes only", () => {
    const m = d().decode("out", loaderBlock(0x0002f3c0));
    expect(m.text).toBe(`boot-loader block, ${loaderBlock(0).length} bytes, loads at 0x0002f3c0`);
    expect(m.group).toBe("loader");
    expect(m.hidden).toBe(6);
  });

  it("the user-memory dump's packets: header text, blocks by size, the end", () => {
    const msgs = restoreMessages([new Uint8Array(64).fill(7)]);
    const x = d();
    expect(x.decode("out", msgs[0]!).text).toBe('user-memory dump header: "V1.02·V1.06d··"');
    const b = x.decode("out", msgs[1]!);
    expect(b).toEqual({ text: `user-memory block, ${msgs[1]!.length} bytes`, group: "usermem", hidden: 6 });
    expect(x.decode("out", msgs[2]!).text).toBe("user-memory dump end");
  });

  it("notes, controllers, transport; anything else is unknown", () => {
    const x = d();
    expect(x.decode("in", Uint8Array.from([0x99, 36, 100])).text).toBe("note on, channel 10: note 36 (C2), velocity 100");
    expect(x.decode("in", Uint8Array.from([0x99, 36, 0])).text).toBe("note off, channel 10: note 36 (C2)");
    expect(x.decode("in", Uint8Array.from([0xb0, 7, 90])).text).toBe("control change, channel 1: controller 7 = 90");
    expect(x.decode("in", Uint8Array.from([0xc2, 4])).text).toBe("program change, channel 3: program 5");
    expect(x.decode("in", Uint8Array.from([0xfa])).text).toBe("start");
    expect(x.decode("in", Uint8Array.from([0xfc])).text).toBe("stop");
    expect(x.decode("in", Uint8Array.from([0xf8]))).toEqual({ text: "clock", group: "clock" });
    expect(x.decode("in", Uint8Array.from([0xf0, 0x43, 1, 2, 0xf7])).text).toBe("SysEx, manufacturer 0x43, 5 bytes (unknown)");
    expect(x.decode("in", Uint8Array.from([0xf0, 0x00, 0x00, 0x0e, 0x2d, 0x09, 0xf7])).text).toContain("(unknown)");
    expect(x.decode("in", Uint8Array.from([0xf0, 0x7d, 0x53, 0x52, 0x31, 0x38, 1, 2, 3, 0xf7])).text).toContain("cable test");
    expect(x.decode("in", Uint8Array.from([0x12])).text).toContain("unknown");
    expect(x.decode("in", Uint8Array.from([0xf5])).text).toContain("unknown");
    expect(noteName(60)).toBe("C4");
    expect(placeOf(0x12345678)).toBe("");
  });
});
