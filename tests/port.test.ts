import { describe, expect, it, vi } from "vitest";
import { MidiReassembler, QueuePort, midiSupport, pacedSend } from "../src/core/port";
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

describe("QueuePort", () => {
  it("recv returns a queued message, waits for one, or times out", async () => {
    vi.useFakeTimers();
    try {
      const p = new QueuePort();
      p.deliver(Uint8Array.of(1));
      expect(await p.recv(0)).toEqual(Uint8Array.of(1));
      expect(await p.recv(0)).toBeNull();
      const waiting = p.recv(500);
      p.deliver(Uint8Array.of(2));
      expect(await waiting).toEqual(Uint8Array.of(2));
      const timing = p.recv(500);
      await vi.advanceTimersByTimeAsync(501);
      expect(await timing).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("recv rejects when aborted; drain empties; listeners see everything", async () => {
    const p = new QueuePort();
    const seen: number[] = [];
    const stop = p.listen((m) => seen.push(m[0]!));
    p.deliver(Uint8Array.of(7));
    p.drain();
    expect(await p.recv(0)).toBeNull();
    const ac = new AbortController();
    const w = p.recv(10_000, ac.signal);
    ac.abort(new Error("stop"));
    await expect(w).rejects.toThrow("stop");
    stop();
    p.deliver(Uint8Array.of(8));
    expect(seen).toEqual([7]);
  });
});

describe("pacedSend", () => {
  it("timestamps at line rate and never schedules more than aheadMs ahead", async () => {
    let t = 1000;
    const sent: [number, number][] = [];
    const leads: number[] = [];
    const out = {
      send: (d: number[] | Uint8Array, ts?: number) => {
        sent.push([d.length, ts ?? -1]);
        leads.push((ts ?? 0) - t);
      },
      clear: vi.fn(),
    };
    const msgs = Array.from({ length: 20 }, () => new Array(240).fill(0)); // 240 bytes = 76.8 ms at 3125 B/s
    const waits: number[] = [];
    await pacedSend(out, msgs, {
      now: () => t,
      wait: async (ms) => {
        waits.push(ms);
        t += ms;
      },
      aheadMs: 200,
    });
    expect(sent).toHaveLength(20);
    for (let i = 0; i < sent.length; i++) expect(sent[i]![1]).toBeCloseTo(1000 + i * 76.8, 6);
    // every message was scheduled no more than 200 ms ahead of "now" when it was sent
    expect(Math.max(...leads)).toBeLessThanOrEqual(200);
    expect(waits.length).toBeGreaterThan(10);
    expect(t).toBeCloseTo(1000 + 20 * 76.8, 6);
    expect(out.clear).not.toHaveBeenCalled();
  });

  it("cancel stops scheduling and clears the output", async () => {
    let t = 0;
    const ac = new AbortController();
    const out = { send: vi.fn(), clear: vi.fn() };
    const msgs = Array.from({ length: 50 }, () => new Array(300).fill(0));
    const p = pacedSend(out, msgs, {
      now: () => t,
      signal: ac.signal,
      aheadMs: 100,
      wait: async (ms, signal) => {
        t += ms;
        if (out.send.mock.calls.length >= 5) ac.abort(new Error("cancelled"));
        signal?.throwIfAborted();
      },
    });
    await expect(p).rejects.toThrow("cancelled");
    expect(out.send.mock.calls.length).toBeLessThan(10);
    expect(out.clear).toHaveBeenCalledOnce();
  });
});

describe("midiSupport", () => {
  const nav = (ua: string, midi: boolean) =>
    ({ userAgent: ua, requestMIDIAccess: midi ? () => Promise.reject() : undefined }) as unknown as Navigator;
  const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
  const SAFARI = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15";
  it("Chrome with Web MIDI is fine", () => expect(midiSupport(nav(CHROME, true), true)).toEqual({ ok: true }));
  it("Safari is a hard stop", () => expect(midiSupport(nav(SAFARI, false), true)).toEqual({ ok: false, reason: "safari" }));
  it("no Web MIDI", () => expect(midiSupport(nav("Something/1.0", false), true)).toEqual({ ok: false, reason: "no-webmidi" }));
  it("not a secure context", () => expect(midiSupport(nav(CHROME, true), false)).toEqual({ ok: false, reason: "insecure" }));
});

describe("samePort: the page never moves to another port by itself", () => {
  const l = [
    { id: "a", name: "Interface A" },
    { id: "b2", name: "Interface B" },
  ];
  it("keeps the chosen id, takes it up again by exact name, else stays on the vanished id", async () => {
    const { samePort } = await import("../src/core/port");
    expect(samePort(l, "a", "Interface A")).toBe("a");
    expect(samePort(l, "b1", "Interface B")).toBe("b2"); // the same device back with a new id
    expect(samePort(l, "c", "Interface C")).toBe("c"); // gone: not replaced by the first port
    expect(samePort(l, "", "")).toBe(""); // nothing chosen: nothing picked
    expect(samePort([...l, { id: "b3", name: "Interface B" }], "b1", "Interface B")).toBe("b1"); // two of that name: ambiguous
    expect(samePort(l, "b1", "interface b")).toBe("b1"); // exact names only
  });
});
