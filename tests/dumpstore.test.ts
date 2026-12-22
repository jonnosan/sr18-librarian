/**
 * vectors/dumpstore.json: jtx-remote's DumpReader over a folder with whole and partial banks, verify_sha256sums and
 * the safety copy's decisions. Then what the page adds: import of a jtx-remote dump folder, export as a .tar.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { fromHex, toHex } from "../src/core/wire";
import { BANK_BYTES, DumpReader, MemoryStore, dumpStatus, binName } from "../src/rom/dumpstore";
import { safetyCopy, sha256Hex, sumsText, verifySha256Sums, type Safety } from "../src/rom/sums";
import { tarHeader, untar } from "../src/rom/tar";
import { dumpTar, folderName, importDump, type PickedFile } from "../src/rom/transfer";
import { pattern, vector } from "./helpers";

const v = vector("dumpstore.json");

function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

describe("DumpReader matches jtx-remote", () => {
  it("reads across banks, from .part files, and stops where the dump stops", async () => {
    const store = new MemoryStore("r");
    for (const [name, spec] of Object.entries<any>(v.reader.files)) await store.put(name, pattern(spec.pattern));
    const r = await DumpReader.open(store);
    for (const c of v.reader.reads) {
      if (c.error) {
        await expect(r.read(c.off, c.n), `${c.off}+${c.n}`).rejects.toThrow(c.message);
      } else {
        const got = await r.read(c.off, c.n);
        expect({ len: got.length, sha256: sha(got), head: toHex(got.subarray(0, 8)) }).toEqual({ len: c.len, sha256: c.sha256, head: c.head });
      }
    }
  });
  it("refuses a folder with no banks", async () => {
    expect(v.reader.no_banks).toBe("FileNotFoundError");
    await expect(DumpReader.open(new MemoryStore("e"))).rejects.toThrow("no bank_NN.bin files");
  });
});

function storeOf(c: any): MemoryStore | null {
  if (!c.files && !c.absent) return null;
  if (c.absent) return new MemoryStore(c.name);
  const files: Record<string, Uint8Array> = {};
  for (const [n, h] of Object.entries<string>(c.files)) files[n] = fromHex(h);
  if (c.sums !== null && c.sums !== undefined) files.SHA256SUMS = new TextEncoder().encode(c.sums);
  return MemoryStore.from(c.name, files);
}

/** What Python's message says, as the TS reason. */
function pythonSays(s: { exit: string | null; out: string[] }): Partial<Safety> & { ok: boolean } {
  if (s.exit === null) return { ok: true, note: s.out[0] } as any;
  const e = s.exit;
  let m = /isn't finished \((\d+) of 32 banks\)/.exec(e);
  if (m) return { ok: false, reason: "unfinished", done: Number(m[1]) } as any;
  if (e.includes("fails its checksums")) return { ok: false, reason: "checksums", note: e.split("\n")[1] } as any;
  m = /does not cover (\d+) of the 32 banks \((\S+) \.\.\.\)/.exec(e);
  if (m) return { ok: false, reason: "uncovered", count: Number(m[1]), first: m[2] } as any;
  if (e.endsWith("is empty.")) return { ok: false, reason: "empty" } as any;
  if (e.endsWith("doesn't exist.")) return { ok: false, reason: "missing" } as any;
  return { ok: false, reason: "no-dump" } as any;
}

describe("verify_sha256sums and the safety copy match jtx-remote", () => {
  for (const c of v.sums) {
    it(c.name, async () => {
      const store = storeOf(c);
      if (c.verify) expect(await verifySha256Sums(store as MemoryStore)).toEqual(c.verify);
      const got: any = await safetyCopy(store);
      const want: any = pythonSays(c.safety);
      // U2: build-recovery takes the same gate as install (the page's recovery uses safetyCopy too)
      expect(pythonSays(c.safety_recovery)).toEqual(want);
      if (got.reason === "uncovered") {
        expect({ ok: false, reason: "uncovered", count: got.missing.length, first: got.missing[0] }).toEqual(want);
      } else expect(got).toEqual(want);
    });
  }
});

function fullDump(): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (let b = 0; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES);
    bank[0] = b;
    bank[BANK_BYTES - 1] = 0xa5;
    files[binName(b)] = bank;
  }
  return files;
}

function picked(files: Record<string, Uint8Array>, dir = "dump"): PickedFile[] {
  return Object.entries(files).map(([name, data]) => ({ name, path: `${dir}/${name}`, bytes: async () => data }));
}

describe("import and export", () => {
  it("imports a complete jtx-remote dump into the store, and the store then passes as a safety copy", async () => {
    const files = fullDump();
    const src = MemoryStore.from("src", files);
    files.SHA256SUMS = new TextEncoder().encode(await sumsText(src));
    const dest = new MemoryStore("unit");
    await dest.put("bank_03.part", new Uint8Array(10)); // a backup begun here is replaced
    const other = { name: "bank_00.bin", path: "dump/old/bank_00.bin", bytes: async () => new Uint8Array(3) };
    const res = await importDump([...picked(files), other, { name: "notes.txt", path: "dump/notes.txt", bytes: async () => new Uint8Array(1) }], dest);
    expect(res).toEqual({ ok: true, note: "SHA256SUMS: 32 file(s) verified" });
    expect((await dest.list()).length).toBe(33);
    expect((await safetyCopy(dest)).ok).toBe(true);
    expect((await dumpStatus(dest)).done).toBe(32);
  });

  it("refuses a dump without SHA256SUMS, one failing it, and banks that are not 1 MB", async () => {
    const files = fullDump();
    const dest = new MemoryStore("unit");
    let res = await importDump(picked(files), dest);
    expect(res.ok).toBe(false);
    expect(await dest.exists()).toBe(false);
    const src = MemoryStore.from("src", files);
    const sums = new TextEncoder().encode(await sumsText(src));
    res = await importDump(picked({ ...files, SHA256SUMS: sums, "bank_09.bin": new Uint8Array(BANK_BYTES) }), dest);
    expect(res.ok === false && res.why).toContain("bank_09.bin hash mismatch");
    const small: Record<string, Uint8Array> = {};
    for (let b = 0; b < 32; b++) small[binName(b)] = new Uint8Array([b]);
    const smallSums = new TextEncoder().encode(await sumsText(MemoryStore.from("s", small)));
    res = await importDump(picked({ ...small, SHA256SUMS: smallSums }), dest);
    expect(res.ok === false && res.why).toContain("not 1 MB");
    expect(await dest.exists()).toBe(false);
  });

  it("exports as a ustar archive that reads back to the same files", async () => {
    const files = fullDump();
    const store = MemoryStore.from("My SR-18", files);
    await store.put("SHA256SUMS", new TextEncoder().encode(await sumsText(store)));
    const parts = await dumpTar(store, 1766400000);
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    expect(all.length % 512).toBe(0);
    const back = untar(all);
    expect([...back.keys()]).toEqual((await store.list()).map((n) => `${folderName("My SR-18")}/${n}`));
    for (const [n, d] of back) expect(sha(d)).toBe(await sha256Hex(await store.read(n.split("/")[1] as string)));
    expect(folderName("My SR-18")).toBe("sr18-rom-My-SR-18");
  });

  it("a tar header carries a valid checksum", () => {
    const h = tarHeader("a/b.bin", 1048576, 1766400000);
    const field = new TextDecoder().decode(h.subarray(148, 156));
    const copy = Uint8Array.from(h);
    copy.fill(0x20, 148, 156);
    expect(parseInt(field, 8)).toBe(copy.reduce((a, b) => a + b, 0));
    expect(new TextDecoder().decode(h.subarray(124, 136))).toBe("00004000000\0");
  });
});

describe("names the page makes", () => {
  it("keeps an export folder short enough for a tar header, and a unit name usable as a folder", async () => {
    const { safeLabel } = await import("../src/ui/BackupView");
    const long = "x".repeat(200);
    expect(folderName(long).length).toBeLessThanOrEqual(60);
    expect(() => tarHeader(`${folderName(long)}/bank_00.bin`, 0, 0)).not.toThrow();
    expect(safeLabel("a/b\\c:d")).toBe("a-b-c-d");
    expect(safeLabel("  ..  ")).toBe("My SR-18");
    expect(safeLabel("")).toBe("My SR-18");
    expect(safeLabel(long).length).toBe(60);
  });
});
