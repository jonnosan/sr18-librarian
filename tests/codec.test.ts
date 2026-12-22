import { describe, expect, it } from "vitest";
import { frame, fromHex, fromNibbles, fromV7, headerOf, nibbles, parse, toHex, v7 } from "../src/core/wire";
import { OddLengthError, hash16 } from "../src/write/hash";
import { pattern, vector } from "./helpers";

const codec = vector("codec.json");
const h16 = vector("hash16.json");

describe("wire codec matches jtx-remote (vectors/codec.json)", () => {
  it.each((codec.v7 as any[]).map((c: any) => [c.value, c.n, c.out] as [any, any, any]))("v7(%s, %s)", (value, n, out) => {
    expect(v7(value, n)).toEqual(out);
  });
  it.each((codec.from_v7 as any[]).map((c: any) => [c.in, c.out] as [any, any]))("fromV7(%j)", (input, out) => {
    expect(fromV7(input)).toBe(out);
  });
  it.each((codec.nibbles as any[]).map((c: any) => [c.in, c.out] as [any, any]))("nibbles(%s)", (input, out) => {
    expect(nibbles(fromHex(input))).toEqual(out);
  });
  it.each((codec.from_nibbles as any[]).map((c: any) => [c.in, c.out] as [any, any]))("fromNibbles(%j)", (input, out) => {
    expect(toHex(fromNibbles(input))).toBe(out);
  });
  it.each((codec.frame as any[]).map((c: any) => [c.op, c.payload, c.out] as [any, any, any]))("frame(%s, %j)", (op, payload, out) => {
    expect(frame(op, payload)).toEqual(out);
  });
  it.each((codec.parse as any[]).map((c: any) => [c.in, c.out] as [any, any]))("parse(%j)", (input, out) => {
    const p = parse(input);
    expect(p === null ? null : [p.op, p.payload]).toEqual(out);
  });
  it.each((codec.frame_xr20 as any[]).map((c: any) => [c.op, c.payload, c.out] as [any, any, any]))("frame(%s, %j, xr20)", (op, payload, out) => {
    expect(frame(op, payload, "xr20")).toEqual(out);
  });
  it.each((codec.header_of as any[]).map((c: any) => [c.in, c.out] as [any, any]))("headerOf(%j)", (input, out) => {
    expect(headerOf(input)).toBe(out);
  });
});

describe("hash16 matches jtx-remote (vectors/hash16.json)", () => {
  it.each((h16.cases as any[]).map((c: any, i: number) => [i, c] as [number, any]))("case %s", (_i, c: any) => {
    const data = c.in !== undefined ? fromHex(c.in) : pattern(c.pattern);
    expect(hash16(data)).toBe(c.out);
  });
  it.each((h16.errors as any[]).map((c: any) => [c.in, c.error] as [any, any]))("odd length %s throws like Python's %s", (input, error) => {
    expect(error).toBe("IndexError");
    expect(() => hash16(fromHex(input))).toThrow(OddLengthError);
  });
});
