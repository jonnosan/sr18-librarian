import { describe, expect, it } from "vitest";
import { command, dumpBlocks, endCount, packK1, packetOk, restoreMessages, splitMessages, unpackK1 } from "../src/formats/sr18file";
import { DumpCatcher, dumpSyx, type CapturedDump } from "../src/core/capture";
import { fromHex, toHex } from "../src/core/wire";
import { vector } from "./helpers";

const v = vector("sr18file.json");

describe("user-memory dump format matches jtx-remote (vectors/sr18file.json)", () => {
  const msgs = restoreMessages(v.restore_messages.blocks.map(fromHex));
  it("restoreMessages", () => expect(msgs.map(toHex)).toEqual(v.restore_messages.out));
  it("command", () => expect(msgs.map(command)).toEqual(v.commands));
  it("dumpBlocks", () => expect(dumpBlocks(msgs).map(toHex)).toEqual(v.dump_blocks));
  it("endCount", () => expect(endCount(msgs[msgs.length - 1]!)).toBe(v.end_count));
  it.each((v.pack_k1 as any[]).map((c: any) => [c.in, c.out] as [any, any]))("packK1(%s)", (i, o) => expect(toHex(packK1(fromHex(i)))).toBe(o));
  it.each((v.unpack_k1 as any[]).map((c: any) => [c.in, c.out] as [any, any]))("unpackK1(%s)", (i, o) => expect(toHex(unpackK1(fromHex(i)))).toBe(o));
  it("splitMessages", () => expect(splitMessages(fromHex(v.split_messages.in)).map(toHex)).toEqual(v.split_messages.out));
  it.each((v.packet_ok as any[]).map((c: any) => [c.in, c.out] as [any, any]))("packetOk(%s)", (i, o) => expect(packetOk(fromHex(i))).toBe(o));
});

describe("DumpCatcher", () => {
  const msgs = restoreMessages(v.restore_messages.blocks.map(fromHex));
  it("catches a 04 … 06 run among other traffic and gives back the same bytes", () => {
    const got: CapturedDump[] = [];
    const c = new DumpCatcher((d) => got.push(d));
    c.feed(Uint8Array.from([0x90, 0x24, 0x64]));
    c.feed(msgs[1]!); // a 05 before any header is ignored
    for (const m of msgs) c.feed(m);
    expect(got).toHaveLength(1);
    const d = got[0]!;
    expect(d.complete).toBe(true);
    expect(d.packets).toBe(3);
    expect(d.endCount).toBe(3);
    expect(d.versions).toEqual(["V1.02", "V1.06d"]);
    expect(toHex(dumpSyx(d))).toBe(msgs.map(toHex).join(""));
  });
  it("flags a bad packet and a short count", () => {
    const got: CapturedDump[] = [];
    const c = new DumpCatcher((d) => got.push(d));
    const bad = Uint8Array.from(msgs[2]!);
    bad[10] = bad[10]! ^ 0x01;
    c.feed(msgs[0]!);
    c.feed(msgs[1]!);
    c.feed(bad);
    c.feed(msgs[4]!);
    expect(got[0]!.complete).toBe(false);
    expect(got[0]!.badPackets).toBe(1);
    expect(got[0]!.packets).toBe(2);
  });
});
