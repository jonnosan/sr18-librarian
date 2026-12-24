/**
 * vectors/firmware.json and vectors/download.json: jtx-remote's update format (decode, encode, spans, XOR, the
 * V2.07 edits on a synthetic update file), the recovery download (build, check, split, decode) and the pacing.
 * No Alesis bytes: the "stock" file is made from a rule, here and in the generator.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import {
  AHEAD_MS,
  BLOCK,
  PAGE,
  ERASE_WAIT,
  HEADER,
  LINE_MARGIN,
  MSG_GAP,
  SECTOR,
  SOUND_ROM_AT,
  TRAILER,
  buildSectorDownload,
  blockLayout,
  checkSectorDownload,
  decodeBlockData,
  gaps,
  messageGap,
  recoveryGaps,
  sectorBaseOf,
  sectorStartMessages,
  splitMessages,
  streamDownload,
  streamUpdate,
  tile,
  updateGaps,
} from "../src/loader/download";
import {
  DEMO_IMAGE,
  DEMO_STOCK_SHA256,
  DEMO_V207_SHA256,
  EDITS,
  STOCK_SHA256,
  UNCHECKED_EDITS,
  V207_SHA256,
  VERSION_OFFSET,
  applyEdits,
  blockXor,
  buildFor,
  buildUpdateFile,
  buildV207,
  decodeMessage,
  demoStockFile,
  demoStockImage,
  demoV207Image,
  encodeMessage,
  identifyFile,
  identifySha,
  imageSpans,
  refuseToSend,
  updateImage,
  type Edit,
} from "../src/loader/firmware";
import { pattern, vector } from "./helpers";

const fw = vector("firmware.json");
const dl = vector("download.json");

function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

function runs<T>(xs: T[]): [T, number][] {
  const out: [T, number][] = [];
  for (const x of xs) {
    const last = out[out.length - 1];
    if (last && last[0] === x) last[1]++;
    else out.push([x, 1]);
  }
  return out;
}

/** The generator's NOR for recovery vectors: ramp() at an absolute offset. */
function rampAt(off: number, n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = ((off + i) * 7 + ((off + i) >> 12)) & 0xff;
  return out;
}

const stock = demoStockFile();

describe("firmware constants match jtx-remote", () => {
  it("SHA-256s, EDITS (our bytes and the stock SHA-256s they replace), format", () => {
    const c = fw.constants;
    expect(STOCK_SHA256).toBe(c.STOCK_SHA256);
    expect(V207_SHA256).toBe(c.V207_SHA256);
    expect(EDITS.map((e) => [...e])).toEqual(c.EDITS);
    expect(TRAILER).toBe(c.TRAILER);
    expect([...HEADER]).toEqual(c.HEADER);
    expect(BLOCK).toBe(c.BLOCK);
    expect(identifySha(STOCK_SHA256)).toBe("stock 1.02");
    expect(identifySha(V207_SHA256)).toBe("V2.07");
    for (const c of fw.identify) expect(identifySha(c.sha256)).toBe(c.out);
  });
});

describe("the synthetic update file (the Demo unit's stock 1.02)", () => {
  const s = fw.synthetic;
  it("is built by the same rule as the generator's", () => {
    expect({ n: DEMO_IMAGE.n, mul: DEMO_IMAGE.mul, add: DEMO_IMAGE.add, version: DEMO_IMAGE.version }).toEqual({
      n: s.spec.n,
      mul: s.spec.mul,
      add: s.spec.add,
      version: s.spec.version,
    });
    expect(VERSION_OFFSET).toBe(s.spec.version_at);
    expect(sha(demoStockImage())).toBe(s.image_sha256);
    expect(sha(stock)).toBe(s.stock_sha256);
    expect(stock.length).toBe(s.stock_len);
    expect(DEMO_STOCK_SHA256).toBe(s.stock_sha256);
    expect(DEMO_V207_SHA256).toBe(s.out_sha256);
    const msgs = splitMessages(stock);
    expect(msgs.length).toBe(s.messages);
    expect([...new Set(msgs.map((m) => m.length))].sort((a, b) => a - b)).toEqual(s.lengths);
  });

  it("decodes, encodes, spans and XORs as jtx-remote", () => {
    const msgs = splitMessages(stock);
    const raws = msgs.map(decodeMessage);
    const spans = imageSpans(raws);
    expect({ count: spans.length, first: spans[0], last: spans[spans.length - 1] }).toEqual(s.spans);
    for (const p of s.picks) {
      expect(toHex(msgs[p.k] as Uint8Array)).toBe(p.stock);
      expect(toHex(raws[p.k] as Uint8Array)).toBe(p.raw);
      expect(blockXor(raws[p.k] as Uint8Array)).toBe(p.xor);
      expect(toHex(encodeMessage(raws[p.k] as Uint8Array, (msgs[p.k] as Uint8Array).length))).toBe(p.stock);
    }
  });

  it("applyEdits (unchecked) gives the generator's V2.07 of it, the changed messages only", async () => {
    const out = await applyEdits(stock, UNCHECKED_EDITS);
    expect(sha(out)).toBe(s.out_sha256);
    expect(out.length).toBe(s.out_len);
    const a = splitMessages(stock);
    const b = splitMessages(out);
    const changed = a.map((m, k) => (toHex(m) === toHex(b[k] as Uint8Array) ? -1 : k)).filter((k) => k >= 0);
    expect(changed).toEqual(s.changed);
    for (const p of s.picks) expect(toHex(b[p.k] as Uint8Array)).toBe(p.out);
    // the demo V2.07 image is the stock image with the edits written in
    const img = Uint8Array.from(b.flatMap((m) => [...decodeMessage(m).subarray(0, -TRAILER)]));
    expect(toHex(img)).toBe(toHex(demoV207Image()));
    expect(String.fromCharCode(...img.subarray(VERSION_OFFSET, VERSION_OFFSET + 5))).toBe("V2.07");
  });

  it("is refused by both of buildV207's gates, as in jtx-remote", async () => {
    await expect(buildV207(stock)).rejects.toThrow(s.build_v207_error);
    await expect(applyEdits(stock, EDITS)).rejects.toThrow(s.checked_error);
    expect(identifySha(sha(stock))).toBe(s.identify_stock);
  });

  it("the page builds the demo V2.07 from it, and only a Demo unit may be sent either", async () => {
    const f = await identifyFile("demo.syx", stock);
    expect(f.kind).toBe("demo-stock");
    const out = await buildFor(f);
    expect(sha(out)).toBe(DEMO_V207_SHA256);
    expect((await identifyFile("v.syx", out)).kind).toBe("demo-v207");
    expect(await refuseToSend(stock, true)).toBeNull();
    expect(await refuseToSend(out, true)).toBeNull();
    expect(await refuseToSend(stock, false)).toMatch(/demo firmware, for the Demo unit only/);
    expect(await refuseToSend(out, false)).toMatch(/Refused/);
    expect(await refuseToSend(new Uint8Array([1, 2, 3]), false)).toMatch(/neither Alesis' stock 1.02 nor V2.07/);
    expect(await refuseToSend(new Uint8Array([1, 2, 3]), true)).toMatch(/Refused/);
    await expect(buildFor({ ...f, kind: "other" })).rejects.toThrow(/only a stock 1.02/);
  });
});

describe("applyEdits on a small update file", () => {
  const sm = fw.small;
  it("is the generator's file", () => {
    expect(toHex(buildUpdateFile(pattern(sm.spec), sm.spec.base))).toBe(sm.syx);
    expect(imageSpans(splitMessages(fromHex(sm.syx)).map(decodeMessage))).toEqual(sm.spans);
  });
  for (const c of sm.cases) {
    it(c.name, async () => {
      const edits = c.edits as Edit[];
      const run = applyEdits(fromHex(sm.syx), edits);
      if (c.error) await expect(run).rejects.toThrow(c.error);
      else expect(toHex(await run)).toBe(c.out);
    });
  }
});

describe("decodeMessage, encodeMessage, blockXor", () => {
  it("match jtx-remote", () => {
    for (const c of fw.decode) expect(toHex(decodeMessage(fromHex(c.msg)))).toBe(c.raw);
    for (const c of fw.encode) {
      if (c.error) expect(() => encodeMessage(fromHex(c.raw), c.length)).toThrow(c.error);
      else expect(toHex(encodeMessage(fromHex(c.raw), c.length))).toBe(c.out);
    }
    for (const c of fw.block_xor) expect(blockXor(fromHex(c.in))).toBe(c.out);
  });
});

describe("recovery downloads match jtx-remote", () => {
  it("constants", () => {
    const c = dl.constants;
    expect({ BLOCK, TRAILER, SOUND_ROM_AT, LINE_MARGIN, MSG_GAP, ERASE_WAIT, SECTOR }).toEqual(c);
  });

  it("builds sector 0x480000 from a dump, the last block overlapping its neighbour", async () => {
    const r = dl.recovery;
    const syx = await buildSectorDownload(rampAt, r.base);
    expect(sha(syx)).toBe(r.sha256);
    expect(syx.length).toBe(r.len);
    const msgs = splitMessages(syx);
    expect(msgs.length).toBe(r.messages);
    const t = tile();
    expect({ count: t.length, first: t.slice(0, 3), last: t.slice(-3) }).toEqual(r.tiles);
    for (const p of r.picks) {
      const m = msgs[p.k] as Uint8Array;
      expect(toHex(m)).toBe(p.msg);
      const [addr, data] = decodeBlockData(m);
      expect([addr, toHex(data)]).toEqual(p.decoded);
    }
    expect(sha(rampAt(r.base, SECTOR))).toBe(r.sector_sha256);
    expect(checkSectorDownload(syx)).toBe(r.base);
    expect(sha(await buildSectorDownload(rampAt, r.last_sector.base))).toBe(r.last_sector.sha256);
  });

  it("refuses what jtx-remote refuses to build", async () => {
    for (const b of dl.builds) {
      const reader = b.short_reader ? (off: number, n: number) => rampAt(off, n - 1) : rampAt;
      await expect(buildSectorDownload(reader, b.base)).rejects.toThrow(b.error);
    }
  });

  it("checkSectorDownload accepts and refuses as jtx-remote", async () => {
    const r = dl.recovery;
    const syx = await buildSectorDownload(rampAt, r.base);
    const msgs = splitMessages(syx);
    const join = (ms: Uint8Array[]) => {
      const out = new Uint8Array(ms.reduce((a, m) => a + m.length, 0));
      let at = 0;
      for (const m of ms) {
        out.set(m, at);
        at += m.length;
      }
      return out;
    };
    const made: Record<string, Uint8Array> = {
      ok: syx,
      tail_missing: join(msgs.slice(0, -1)),
      no_first_block: join(msgs.slice(1)),
      firmware_file: stock,
      empty: new Uint8Array(0),
      duplicated: join([...msgs, msgs[7] as Uint8Array]),
      reordered: join([msgs[0] as Uint8Array, msgs[2] as Uint8Array, msgs[1] as Uint8Array, ...msgs.slice(3)]),
      base_again: join([...msgs.slice(0, 300), msgs[0] as Uint8Array, ...msgs.slice(300)]),
    };
    for (const c of dl.checks) {
      const b = c.syx ? fromHex(c.syx) : made[c.name];
      if (!b) {
        // the cases too long to keep in the vectors are rebuilt here from the recovery
        const bad: Uint8Array[] = msgs.map((m) => Uint8Array.from(m));
        if (c.name === "bad_checksum") (bad[5] as Uint8Array)[40]! ^= 0x01;
        else if (c.name === "bad_header") (bad[3] as Uint8Array)[5] = 0x04;
        else if (c.name === "next_sector") {
          const extra = await buildSectorDownload(rampAt, r.base + SECTOR);
          bad[bad.length - 1] = splitMessages(extra)[0] as Uint8Array;
        } else if (c.name === "bad_trailer") {
          const raw = decodeMessage(bad[2] as Uint8Array);
          raw[BLOCK + 9] = 0x06;
          raw[raw.length - 1] = blockXor(raw);
          bad[2] = encodeMessage(raw, (bad[2] as Uint8Array).length);
        } else if (c.name === "app_sector") {
          const parts = tile().map((o) => {
            const raw = [...rampAt(0x60000 + o, BLOCK), ...[0x60000 + o].flatMap((a) => [a & 0xff, (a >> 8) & 0xff, (a >> 16) & 0xff, a >>> 24]), 0, 0, 0, 0, 0, 5, 0];
            raw[raw.length - 1] = blockXor(raw);
            return encodeMessage(raw, (msgs[0] as Uint8Array).length);
          });
          bad.splice(0, bad.length, ...parts);
        } else throw new Error(`no rebuild for ${c.name}`);
        const got = join(bad);
        if (c.error) expect(() => checkSectorDownload(got), c.name).toThrow(c.error);
        else expect(checkSectorDownload(got)).toBe(c.base);
        continue;
      }
      if (c.sha256) expect(sha(b), c.name).toBe(c.sha256);
      if (c.error) expect(() => checkSectorDownload(b), c.name).toThrow(c.error);
      else expect(checkSectorDownload(b), c.name).toBe(c.base);
    }
  });

  it("splitMessages and sectorBaseOf", () => {
    for (const c of dl.split) {
      if (c.error) expect(() => splitMessages(fromHex(c.in)), c.name).toThrow(c.error === "ValueError" ? /F7/ : c.error);
      else expect(splitMessages(fromHex(c.in)).map(toHex)).toEqual(c.out);
    }
    for (const c of dl.sector_base_of) expect(sectorBaseOf(c.in)).toBe(c.out);
  });
});

describe("pacing matches jtx-remote", () => {
  it("message_gap and the delays after each message of an update and a recovery", async () => {
    for (const c of dl.message_gap) expect(messageGap(c.len)).toBe(c.out);
    const up = updateGaps(stock);
    expect(runs(up)).toEqual(dl.gaps.update.runs);
    expect(runs(splitMessages(stock).map((m) => m.length))).toEqual(dl.gaps.update.lengths);
    // the total is correctly rounded (math.fsum): Python's sum() differs between versions in the last bits
    expect(up.reduce((a, b) => a + b, 0)).toBeCloseTo(dl.gaps.update.total, 9);
    const rec = recoveryGaps(await buildSectorDownload(rampAt, dl.recovery.base));
    expect(runs(rec)).toEqual(dl.gaps.recovery.runs);
    expect(rec.reduce((a, b) => a + b, 0)).toBeCloseTo(dl.gaps.recovery.total, 9);
    const two = splitMessages(await buildSectorDownload(rampAt, dl.recovery.base)).slice(0, 2);
    expect(gaps(two)).toEqual(dl.gaps.erase_none_first);
  });

  it("an update waits ERASE_WAIT after each message whose block holds a page on a 128 KB boundary", async () => {
    const msgs = splitMessages(stock);
    const ss = dl.sector_starts;
    expect(PAGE).toBe(32);
    expect(sectorStartMessages(msgs)).toEqual(ss.update);
    expect(ss.update).toEqual([0, 682, 1365]);
    const lay = blockLayout(msgs);
    for (const [k, want] of ss.layout_picks) expect(lay[k]).toEqual(want);
    // from the load address and length, not the index: pages that miss the boundary don't count, one that reaches it does
    for (const c of ss.cases) expect(sectorStartMessages([fromHex(c.msg)])).toEqual(c.starts);
    expect(sectorStartMessages(splitMessages(await buildSectorDownload(rampAt, dl.recovery.base)))).toEqual(ss.recovery);
    const up = updateGaps(stock);
    expect(up.flatMap((g, k) => (g === ERASE_WAIT ? [k] : []))).toEqual([0, 682, 1365]);
    expect(updateGaps(stock, 2.5).filter((g) => g === 2.5).length).toBe(3);
    expect(() => blockLayout([Uint8Array.from([0xf0, ...HEADER, 0x01, 0xf7])])).toThrow("short message");
  });

  it("updateImage: the decoded app, contiguous from 0x20000, or refused", () => {
    const ui = dl.update_image;
    const img = updateImage(stock);
    expect(img.length).toBe(ui.len);
    expect(sha(img)).toBe(ui.sha256);
    expect(sha(img)).toBe(sha(demoStockImage()));
    const msgs = splitMessages(stock);
    const two = new Uint8Array([...(msgs[0] as Uint8Array), ...(msgs[2] as Uint8Array)]);
    expect(() => updateImage(two)).toThrow(ui.refused[0]);
    const exact = fromHex(dl.sector_starts.cases[2].msg);
    expect(() => updateImage(exact)).toThrow(ui.refused[1]);
  });

  /** A fake clock and a MIDIOutput that records (message, timestamp). */
  function fake() {
    let t = 1000;
    const sent: [number, number][] = [];
    const waits: number[] = [];
    return {
      sent,
      waits,
      output: { send: (d: number[] | Uint8Array, ts?: number) => sent.push([d.length, ts ?? -1]) },
      now: () => t,
      wait: async (ms: number) => {
        waits.push(ms);
        t += ms;
      },
      advance: (ms: number) => (t += ms),
    };
  }

  it("streamUpdate: timestamps at max(now, last + gap), never more than about 1 s ahead", async () => {
    const f = fake();
    const n = await streamUpdate(f.output, stock, { now: f.now, wait: f.wait });
    expect(n).toBe(1707);
    const want = updateGaps(stock);
    let t = 1000;
    f.sent.forEach(([, ts], k) => {
      expect(ts).toBeCloseTo(t, 6);
      t = ts + (want[k] as number) * 1000;
    });
    expect(f.now()).toBeCloseTo(t, 6); // resolves once the last message's wait has passed
    for (let k = 0; k < f.sent.length; k++) expect((f.sent[k] as [number, number])[1] - 1000).toBeGreaterThanOrEqual(0);
    // a message is handed over at most AHEAD_MS before its time
    const fake2 = fake();
    const lead: number[] = [];
    await streamUpdate({ send: (_d, ts) => lead.push((ts as number) - fake2.now()) }, stock, { now: fake2.now, wait: fake2.wait });
    expect(Math.max(...lead)).toBeLessThanOrEqual(AHEAD_MS + 1e-6);
  });

  it("streamUpdate: 4 s after messages 0, 682 and 1365 (the sector starts), the line time after the rest", async () => {
    const f = fake();
    await streamUpdate(f.output, stock, { now: f.now, wait: f.wait });
    const d = f.sent.slice(1).map(([, ts], k) => ts - (f.sent[k] as [number, number])[1]);
    expect(d.flatMap((ms, k) => (Math.abs(ms - 4000) < 1e-6 ? [k] : []))).toEqual([0, 682, 1365]);
    expect(d[1]).toBeCloseTo(messageGap(239) * 1000, 6);
  });

  it("streamDownload: checks the file first, then 4 s after the erasing block", async () => {
    const f = fake();
    await expect(streamDownload(f.output, stock, { now: f.now, wait: f.wait })).rejects.toThrow(/not the base of a sound-ROM sector/);
    expect(f.sent.length).toBe(0);
    const syx = await buildSectorDownload(rampAt, dl.recovery.base);
    await streamDownload(f.output, syx, { now: f.now, wait: f.wait });
    expect(f.sent.length).toBe(683);
    const [t0, t1, t2] = f.sent.map((x) => x[1]);
    expect((t1 as number) - (t0 as number)).toBeCloseTo(4000, 6);
    expect((t2 as number) - (t1 as number)).toBeCloseTo(messageGap(239) * 1000, 6);
    expect(f.now() - 1000).toBeCloseTo(dl.gaps.recovery.total * 1000, 3);
  });

  it("a cancel stops the scheduling within the lead", async () => {
    const f = fake();
    const ctl = new AbortController();
    const out = {
      send: (d: number[] | Uint8Array, ts?: number) => {
        f.sent.push([d.length, ts ?? -1]);
        if (f.sent.length === 100) ctl.abort();
      },
    };
    await expect(streamUpdate(out, stock, { now: f.now, wait: f.wait, signal: ctl.signal })).rejects.toBeTruthy();
    expect(f.sent.length).toBe(100);
    // it settles only once the last message handed over (and its wait) is on the wire: nothing sent next can
    // land among the tail of the cancelled stream
    const want = updateGaps(stock);
    const [, lastTs] = f.sent[99] as [number, number];
    expect(f.now()).toBeGreaterThanOrEqual(lastTs + (want[99] as number) * 1000 - 1e-6);
  });

  it("a late timer (hidden or throttled tab) never bunches messages: every gap is at least its wait", async () => {
    const f = fake();
    let n = 0;
    // every 7th wait oversleeps by 5 s, every 11th by 61 s (Chrome's intensive throttling of hidden tabs)
    const late = async (ms: number) => {
      n++;
      f.advance(ms + (n % 11 === 0 ? 61_000 : n % 7 === 0 ? 5_000 : 0));
    };
    await streamUpdate(f.output, stock, { now: f.now, wait: late });
    const want = updateGaps(stock);
    expect(f.sent.length).toBe(1707);
    for (let k = 1; k < f.sent.length; k++) {
      const gap = (f.sent[k] as [number, number])[1] - (f.sent[k - 1] as [number, number])[1];
      expect(gap).toBeGreaterThanOrEqual((want[k - 1] as number) * 1000 - 1e-6);
    }
  });

  it("the Demo unit's speed divides every wait", async () => {
    const f = fake();
    await streamUpdate(f.output, stock, { now: f.now, wait: f.wait, speed: 10 });
    expect(f.now() - 1000).toBeCloseTo((dl.gaps.update.total * 1000) / 10, 3);
  });
});
