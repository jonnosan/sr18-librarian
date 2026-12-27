/**
 * A reply that arrives after its timeout is never taken for the next request (jtx-remote 3f1a625, the same cases
 * as its tests/test_sr18_late_replies.py). After a timeout the next request first sends one ping and reads past
 * everything before that ping's reply; a peek or poke reply for another address is a stray; nothing is ever sent
 * again by itself. Without a timeout the frames are exactly as before.
 */
import { driver } from "./helpers";
import { describe, expect, it } from "vitest";
import { MonitorRefused, SR18, SR18Error } from "../src/core/monitor";
import type { RecvPort as Port } from "../src/sim/line";
import type { Bytes } from "../src/core/wire";
import { CALL, ERROR, PEEK, PING, POKE, REPLY, frame, nibbles, parse, v7 } from "../src/core/wire";
import { SimSR18 } from "../src/sim/sim";

/**
 * The sim behind a port whose replies can be held back: `hold()` keeps the replies to the next message, and they
 * arrive just after the message sent after it (past that request's drain).
 */
class LatePort implements Port {
  readonly label = "late";
  readonly sim = new SimSR18({ strict: false });
  q: Bytes[] = [];
  held: Bytes[] | null = null;
  readonly sent: number[] = [];
  answer = true;
  t = 0;
  private holdNext = false;
  /** Called before each message is handled (a test's own stray). */
  before: (() => void) | null = null;
  private fresh: Bytes[] = [];

  constructor() {
    this.sim.listen((m) => this.fresh.push(m));
  }

  hold() {
    this.holdNext = true;
  }
  send(msg: ArrayLike<number>): void {
    const m = Uint8Array.from(msg);
    this.sent.push(parse(m)?.op ?? -1);
    this.before?.();
    if (this.held) {
      this.q.push(...this.held);
      this.held = null;
    }
    const at = this.q.length;
    if (this.answer) {
      this.sim.send(m);
      this.sim.drain();
      this.q.push(...this.fresh);
      this.fresh = [];
    }
    if (this.holdNext) {
      this.held = this.q.splice(at);
      this.holdNext = false;
    }
  }
  async recv(ms: number): Promise<Bytes | null> {
    const m = this.q.shift();
    if (m) return m;
    this.t += Math.max(ms, 0);
    return null;
  }
  drain(): void {
    this.q.length = 0;
  }
  listen(): () => void {
    return () => undefined;
  }
  close(): void {}
}

function dev() {
  const port = new LatePort();
  const d = driver(port, { now: () => port.t, replyTimeoutMs: 50 });
  return { d, port };
}
const late = (op: number, payload: number[]) => Uint8Array.from(frame(op, payload));

describe("late replies (jtx-remote 3f1a625)", () => {
  it("a late call reply is not taken for the next call", async () => {
    const { d, port } = dev();
    port.sim.calls.set(0x1234, 7);
    port.sim.calls.set(0x5678, 9);
    port.hold();
    await expect(d.call(0x1234)).rejects.toThrow(/no call reply/);
    expect(d.stale).toBe(true);
    expect(await d.call(0x5678)).toBe(9); // not 7, the late reply to the first call
    expect(port.sent).toEqual([CALL, PING, CALL]); // the first call never sent again
    expect([d.strays, d.stale]).toEqual([1, false]);
  });

  it("a late peek reply for another address does not fail the next peek", async () => {
    const { d, port } = dev();
    port.sim.writeRam(0x1000, [1, 2, 3, 4]);
    port.sim.writeRam(0x2000, [5, 6, 7, 8]);
    port.hold();
    await expect(d.peek(0x1000, 4)).rejects.toThrow(/no peek reply/);
    expect([...(await d.peek(0x2000, 4))]).toEqual([5, 6, 7, 8]);
    expect(port.sent).toEqual([PEEK, PING, PEEK]);
    expect(d.strays).toBe(1);
  });

  it("a stray peek reply is skipped and counted without a timeout (no ping)", async () => {
    const { d, port } = dev();
    port.sim.writeRam(0x2000, [5, 6, 7, 8]);
    port.before = () => port.q.push(late(PEEK | REPLY, [...v7(0x1000, 5), ...v7(4, 2), ...nibbles([0xaa, 0xaa, 0xaa, 0xaa])]));
    expect([...(await d.peek(0x2000, 4))]).toEqual([5, 6, 7, 8]);
    expect([d.strays, port.sent]).toEqual([1, [PEEK]]);
  });

  it("a late poke reply for another address is a stray", async () => {
    const { d, port } = dev();
    port.hold();
    await expect(d.poke(0x1f4000, [1])).rejects.toThrow(/no poke reply/);
    await d.poke(0x1f4100, [2]);
    expect([port.sent, d.strays]).toEqual([[POKE, PING, POKE], 1]);
  });

  it("a late ERROR reply is read past by the ping", async () => {
    const { d, port } = dev();
    port.hold();
    await expect(d.peek(0x1000, 4)).rejects.toThrow(/no peek reply/);
    port.held = [late(ERROR, [PEEK])];
    port.sim.writeRam(0x2000, [9]);
    expect([...(await d.peek(0x2000, 1))]).toEqual([9]);
    expect([port.sent, d.strays]).toEqual([[PEEK, PING, PEEK], 1]);
  });

  it("after a timeout an unanswered ping stops there; the call is never repeated", async () => {
    const { d, port } = dev();
    port.hold();
    await expect(d.call(0x1234)).rejects.toThrow(SR18Error);
    port.held = null; // that reply is lost for good
    port.answer = false;
    await expect(d.call(0x1234)).rejects.toThrow(/did not answer the ping/);
    expect(port.sent).toEqual([CALL, PING]);
    port.answer = true;
    expect(await d.call(0x1234)).toBe(0);
    expect(port.sent).toEqual([CALL, PING, PING, CALL]);
    expect(d.stale).toBe(false);
  });

  it("pingState after a timeout takes only its own reply", async () => {
    const { d, port } = dev();
    port.hold();
    await expect(d.peek(0x1000, 4)).rejects.toThrow(SR18Error);
    port.held = [late(ERROR, [PEEK])];
    expect((await d.pingState()).state).toBe("ok"); // the late ERROR is skipped
    expect([d.stale, d.strays, port.sent]).toEqual([false, 1, [PEEK, PING]]);
  });

  it("without a timeout an ERROR reply still refuses", async () => {
    const { d, port } = dev();
    port.held = [late(ERROR, [PEEK])];
    await expect(d.peek(0x1000, 1)).rejects.toThrow(MonitorRefused);
  });

  it("no timeout, no extra frames", async () => {
    const { d, port } = dev();
    await d.pingState();
    await d.peek(0x1000, 100);
    await d.poke(0x1f4000, new Uint8Array(60));
    await d.call(0x1234);
    expect(port.sent).toEqual([PING, PEEK, PEEK, PEEK, POKE, POKE, CALL]);
    expect(d.strays).toBe(0);
  });
});
