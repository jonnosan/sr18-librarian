import { describe, expect, it, vi } from "vitest";
import { MidiReassembler } from "jtx-panel-kit/core/port";
import { toHex } from "../src/core/wire";

function collect() {
  const got: string[] = [];
  const r = new MidiReassembler((m) => got.push(toHex(m)));
  return { got, r };
}

const PING_REPLY = [0xf0, 0x00, 0x00, 0x0e, 0x2d, 0x08, 0x40, 0x01, 0x4d, 0xf7];

describe("MidiReassembler", () => {
  it("passes a whole SysEx through", () => {
    const { got, r } = collect();
    r.push(PING_REPLY);
    expect(got).toEqual(["f000000e2d0840014df7"]);
  });

  it("joins a SysEx split over several events, at every split point", () => {
    for (let a = 1; a < PING_REPLY.length; a++) {
      for (let b = a; b < PING_REPLY.length; b++) {
        const { got, r } = collect();
        r.push(PING_REPLY.slice(0, a));
        r.push(PING_REPLY.slice(a, b));
        r.push(PING_REPLY.slice(b));
        expect(got).toEqual(["f000000e2d0840014df7"]);
      }
    }
  });

  it("strips real-time bytes inside a SysEx (clock, active sensing, start/stop)", () => {
    const { got, r } = collect();
    r.push([0xf0, 0x00, 0xf8, 0x00, 0x0e, 0xfe, 0x2d, 0x08, 0x40, 0xfa, 0x01, 0xfc, 0x4d, 0xf8, 0xf7]);
    expect(got).toEqual(["f000000e2d0840014df7"]);
    expect(r.realtime).toBe(5);
  });

  it("drops real-time bytes outside a SysEx too, and keeps channel messages whole", () => {
    const { got, r } = collect();
    r.push([0xf8, 0x99, 0x24, 0xf8, 0x64, 0xfe]);
    expect(got).toEqual(["992464"]);
  });

  it("drops junk before F0", () => {
    const { got, r } = collect();
    r.push([0x12, 0x34, 0x56, ...PING_REPLY]);
    expect(got).toEqual(["f000000e2d0840014df7"]);
    expect(r.dropped).toBe(3);
  });

  it("drops a SysEx cut short by a new F0, keeps the next", () => {
    const { got, r } = collect();
    r.push([0xf0, 0x00, 0x00, 0x0e]);
    r.push(PING_REPLY);
    expect(got).toEqual(["f000000e2d0840014df7"]);
    expect(r.dropped).toBe(4);
  });

  it("drops a SysEx cut short by a status byte, and keeps that message", () => {
    const { got, r } = collect();
    r.push([0xf0, 0x00, 0x00, 0x90, 0x3c, 0x64]);
    expect(got).toEqual(["903c64"]);
    expect(r.dropped).toBe(3);
  });

  it("expands running status and drops a lone F7", () => {
    const { got, r } = collect();
    r.push([0x90, 0x3c, 0x64, 0x3e, 0x00, 0xf7, 0xc0, 0x05]);
    expect(got).toEqual(["903c64", "903e00", "c005"]);
    expect(r.dropped).toBe(1);
  });

  it("two messages in one event", () => {
    const { got, r } = collect();
    r.push([...PING_REPLY, ...PING_REPLY]);
    expect(got).toHaveLength(2);
  });
});
