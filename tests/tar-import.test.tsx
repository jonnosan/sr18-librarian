// @vitest-environment happy-dom
/**
 * A ROM backup imported from a .tar: the page's own download, and the one-folder tar most people have (another
 * folder name, "./" in front, macOS's extra files and pax headers), checked by the same SHA256SUMS gate as a folder,
 * into the current unit name's store. Anything else is refused in words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, resetDemos } from "../src/ui/connection";
import { BANK_BYTES, MemoryStore, MemoryStores, NUM_BANKS, SUMS, binName, dumpStatus } from "../src/rom/dumpstore";
import { sha256Hex, sumsText } from "../src/rom/sums";
import { tarHeader, tarParts, readTar } from "../src/rom/tar";
import { dumpTar, fromTar, importDump } from "../src/rom/transfer";
import { enterDemo, openTab } from "./helpers";

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

let banks: Uint8Array[] | null = null;
function bankData(): Uint8Array[] {
  banks ??= Array.from({ length: NUM_BANKS }, (_, b) => new Uint8Array(BANK_BYTES).fill(b + 1));
  return banks;
}

async function sums(files: Map<string, Uint8Array>): Promise<Uint8Array> {
  let text = "";
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) text += `${await sha256Hex(data)}  ${name}\n`;
  return new TextEncoder().encode(text);
}

/** The 32 banks and their SHA256SUMS, as named files. */
async function dumpFiles(): Promise<Map<string, Uint8Array>> {
  const m = new Map<string, Uint8Array>();
  bankData().forEach((d, b) => m.set(binName(b), d));
  m.set(SUMS, await sums(m));
  return m;
}

/** A header of another type (a pax "x", a folder "5"), its checksum made again. */
function typed(name: string, size: number, type: string): Uint8Array {
  const h = tarHeader(name, size, 0);
  h[156] = type.charCodeAt(0);
  for (let i = 148; i < 156; i++) h[i] = 32;
  let sum = 0;
  for (const b of h) sum += b;
  const s = sum.toString(8).padStart(6, "0") + "\0 ";
  for (let i = 0; i < 8; i++) h[148 + i] = s.charCodeAt(i);
  return h;
}

function padded(data: Uint8Array): Uint8Array[] {
  const pad = (512 - (data.length % 512)) % 512;
  return pad ? [data, new Uint8Array(pad)] : [data];
}

/** A tar as macOS's tar writes one: "./folder/", pax headers, "._" files beside each. */
async function macTar(folder: string): Promise<Uint8Array> {
  const parts: Uint8Array[] = [typed(`./${folder}/`, 0, "5")];
  for (const [name, data] of await dumpFiles()) {
    const pax = new TextEncoder().encode(`30 mtime=1735000000.000000\n`);
    parts.push(typed(`./${folder}/PaxHeader/${name}`, pax.length, "x"), ...padded(pax));
    const junk = new Uint8Array(82).fill(7);
    parts.push(tarHeader(`./${folder}/._${name}`, junk.length, 0), ...padded(junk));
    parts.push(tarHeader(`./${folder}/${name}`, data.length, 0), ...padded(data));
  }
  parts.push(new Uint8Array(1024));
  return join(parts);
}

async function imported(tar: Uint8Array): Promise<{ ok: boolean; why?: string; store: MemoryStore }> {
  const store = new MemoryStore("dest");
  const t = fromTar(tar);
  if (!t.ok) return { ok: false, why: t.why, store };
  const r = await importDump(t.files, store);
  return r.ok ? { ok: true, store } : { ok: false, why: r.why, store };
}

describe("fromTar + importDump", () => {
  it("the page's own .tar comes back whole", async () => {
    const src = new MemoryStore("My SR-18");
    for (const [name, data] of await dumpFiles()) await src.put(name, data);
    const r = await imported(join(await dumpTar(src)));
    expect(r.ok).toBe(true);
    expect((await dumpStatus(r.store)).done).toBe(32);
    expect(await sumsText(r.store)).toBe(new TextDecoder().decode((await dumpFiles()).get(SUMS)));
  });

  it("a one-folder tar made elsewhere (macOS: ./, pax headers, ._ files): the banks only", async () => {
    const tar = await macTar("alesis-sr18-sound-rom-v1.06d");
    expect(readTar(tar).some((e) => e.path.endsWith("._bank_00.bin"))).toBe(true);
    const r = await imported(tar);
    expect(r.ok).toBe(true);
    expect((await r.store.list()).sort()).toEqual([...(await dumpFiles()).keys()].sort());
  });

  it("refuses the banks at the top with no folder, or in two folders", async () => {
    const files = [...(await dumpFiles())];
    const flat = join(tarParts(files.map(([name, data]) => ({ name, data }))));
    expect((await imported(flat)).why).toContain("one folder at the top");
    const two = join(tarParts(files.map(([name, data], i) => ({ name: `${i % 2 ? "a" : "b"}/${name}`, data }))));
    expect((await imported(two)).why).toContain("one folder at the top");
    const deep = join(tarParts(files.map(([name, data]) => ({ name: `a/b/${name}`, data }))));
    expect((await imported(deep)).why).toContain("one folder at the top");
  });

  it("refuses what is not a tar, a tar with no banks, and one cut short", async () => {
    expect((await imported(new Uint8Array(3000).fill(65))).why).toContain("not a tar archive");
    expect((await imported(join(tarParts([{ name: "x/readme.txt", data: new Uint8Array(5) }])))).why).toContain("not an SR-18 ROM backup");
    const whole = join(tarParts([{ name: "d/bank_00.bin", data: new Uint8Array(BANK_BYTES) }]));
    expect((await imported(whole.subarray(0, 600_000))).why).toContain("cut short");
  });

  it("the same SHA256SUMS gate as a folder: a changed bank, a missing bank, no SHA256SUMS", async () => {
    const files = await dumpFiles();
    const bad = new Map(files);
    const b5 = Uint8Array.from(files.get(binName(5))!);
    b5[100] = (b5[100] as number) ^ 1;
    bad.set(binName(5), b5);
    const tarOf = (m: Map<string, Uint8Array>) => join(tarParts([...m].map(([name, data]) => ({ name: `dump/${name}`, data }))));
    expect((await imported(tarOf(bad))).why).toContain("bank_05.bin hash mismatch");
    const missing = new Map(files);
    missing.delete(binName(31));
    expect((await imported(tarOf(missing))).ok).toBe(false);
    const nosums = new Map(files);
    nosums.delete(SUMS);
    const r = await imported(tarOf(nosums));
    expect(r.ok).toBe(false);
    expect(await r.store.list()).toEqual([]);
  });
});

describe("Import a backup .tar, in Backup & restore", () => {
  let root: HTMLElement;
  afterEach(() => {
    render(null, root);
    root.remove();
    resetDemos();
  });

  async function pick(file: File) {
    const input = root.querySelector("input[aria-label='ROM backup .tar']") as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  async function until(cond: () => boolean, ms = 20000) {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  it("beside Import a backup folder; into the current unit name's store; a wrong one refused in words", async () => {
    const stores = new MemoryStores();
    root = document.createElement("div");
    document.body.append(root);
    render(<App stores={stores} />, root);
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    const labels = [...root.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels.indexOf("Import a backup .tar")).toBe(labels.indexOf("Import a backup folder") + 1);

    await pick(new File([new Uint8Array(2048).fill(1) as BlobPart], "notes.tar"));
    await until(() => root.textContent!.includes("✗ Not imported: That file can't be read"));
    expect((await dumpStatus(stores.open(DEMO_LABEL))).done).toBe(0);

    await pick(new File([(await macTar("sr18-rom")) as BlobPart], "sr18-rom.tar"));
    await until(() => root.textContent!.includes("✓ Imported: SHA256SUMS: 32 file(s) verified"));
    expect((await dumpStatus(stores.open(DEMO_LABEL))).done).toBe(32);
  }, 30000);
});
