/**
 * Where a ROM dump lives: a folder of files in jtx-remote's `dump-rom` layout (`bank_NN.bin`, a bank not finished
 * yet as `bank_NN.part`, and `SHA256SUMS` once all 32 are in), one folder per unit label.
 *
 * `DumpStore` is the folder; `MemoryStore` keeps it in memory (tests, and browsers without OPFS); `OpfsStore`
 * (opfs.ts) keeps it in the browser's Origin Private File System, written by a Worker through
 * FileSystemSyncAccessHandle. `DumpReader` reads the NOR back out of a store, as jtx-remote's `DumpReader` does
 * (sr18_soundrom.py).
 */

export const BANK_BYTES = 0x100000;
export const NUM_BANKS = 32;
export const SUMS = "SHA256SUMS";

export function binName(bank: number): string {
  return `bank_${String(bank).padStart(2, "0")}.bin`;
}

export function partName(bank: number): string {
  return `bank_${String(bank).padStart(2, "0")}.part`;
}

/** Python's glob "bank_*.bin" on a bare name. */
export function isBankBin(name: string): boolean {
  return name.length >= 9 && name.startsWith("bank_") && name.endsWith(".bin");
}

/** Python's glob "bank_*.part" on a bare name (bank_NN.part, and the older bank_NN.bin.part). */
export function isBankPart(name: string): boolean {
  return name.length >= 10 && name.startsWith("bank_") && name.endsWith(".part");
}

/** One folder of files. Every write is flushed before its promise resolves. */
export interface DumpStore {
  readonly label: string;
  /** Does the folder exist (anything written to it yet)? */
  exists(): Promise<boolean>;
  /** File names, sorted. */
  list(): Promise<string[]>;
  /** A file's size, or null when it is not there. */
  size(name: string): Promise<number | null>;
  /** `n` bytes (fewer at the end of the file) from `off`; the whole file when `n` is left out. Throws if absent. */
  read(name: string, off?: number, n?: number): Promise<Uint8Array>;
  /** Write `data` at `off`, creating the file (and the folder) if need be. */
  write(name: string, off: number, data: Uint8Array): Promise<void>;
  /** Create an empty file unless it is there. */
  touch(name: string): Promise<void>;
  /** Replace the whole file with `data`. */
  put(name: string, data: Uint8Array): Promise<void>;
  truncate(name: string, n: number): Promise<void>;
  /** Rename, replacing `to` if it is there. */
  rename(from: string, to: string): Promise<void>;
  remove(name: string): Promise<void>;
}

/** The store layer: the folders (unit labels) there are, and one by label. */
export interface Stores {
  readonly kind: "opfs" | "memory";
  labels(): Promise<string[]>;
  open(label: string): DumpStore;
  removeLabel(label: string): Promise<void>;
}

export class StoreError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "StoreError";
  }
}

export class MemoryStore implements DumpStore {
  readonly files = new Map<string, Uint8Array>();
  private made = false;

  constructor(readonly label = "memory") {}

  static from(label: string, files: Record<string, Uint8Array> | Map<string, Uint8Array>): MemoryStore {
    const s = new MemoryStore(label);
    s.made = true;
    for (const [k, v] of files instanceof Map ? files : Object.entries(files)) s.files.set(k, Uint8Array.from(v));
    return s;
  }

  async exists(): Promise<boolean> {
    return this.made;
  }
  async list(): Promise<string[]> {
    return [...this.files.keys()].sort();
  }
  async size(name: string): Promise<number | null> {
    return this.files.get(name)?.length ?? null;
  }
  async read(name: string, off = 0, n?: number): Promise<Uint8Array> {
    const f = this.files.get(name);
    if (!f) throw new StoreError(`${name}: no such file`);
    return f.slice(off, n === undefined ? f.length : off + n);
  }
  async write(name: string, off: number, data: Uint8Array): Promise<void> {
    this.made = true;
    const f = this.files.get(name) ?? new Uint8Array(0);
    const end = Math.max(f.length, off + data.length);
    const g = end === f.length ? f : new Uint8Array(end);
    if (g !== f) g.set(f);
    g.set(data, off);
    this.files.set(name, g);
  }
  async touch(name: string): Promise<void> {
    this.made = true;
    if (!this.files.has(name)) this.files.set(name, new Uint8Array(0));
  }
  async put(name: string, data: Uint8Array): Promise<void> {
    this.made = true;
    this.files.set(name, Uint8Array.from(data));
  }
  async truncate(name: string, n: number): Promise<void> {
    const f = this.files.get(name);
    if (!f) throw new StoreError(`${name}: no such file`);
    const g = new Uint8Array(n);
    g.set(f.subarray(0, Math.min(n, f.length)));
    this.files.set(name, g);
  }
  async rename(from: string, to: string): Promise<void> {
    const f = this.files.get(from);
    if (!f) throw new StoreError(`${from}: no such file`);
    this.files.delete(from);
    this.files.set(to, f);
  }
  async remove(name: string): Promise<void> {
    this.files.delete(name);
  }
}

export class MemoryStores implements Stores {
  readonly kind = "memory" as const;
  readonly stores = new Map<string, MemoryStore>();
  async labels(): Promise<string[]> {
    const out: string[] = [];
    for (const [k, s] of this.stores) if (await s.exists()) out.push(k);
    return out.sort();
  }
  open(label: string): MemoryStore {
    let s = this.stores.get(label);
    if (!s) this.stores.set(label, (s = new MemoryStore(label)));
    return s;
  }
  async removeLabel(label: string): Promise<void> {
    this.stores.delete(label);
  }
}

export class DumpEOF extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "EOFError";
  }
}

/**
 * The NOR read back from a store's bank files, full or partial (jtx-remote `DumpReader`). A bank not finished is
 * read from its `bank_NN.part` (or the older `bank_NN.bin.part`) as far as it goes; a whole `.bin` wins over a
 * `.part` of the same bank. Banks are loaded on first use and kept.
 */
export class DumpReader {
  private cache = new Map<number, Uint8Array>();

  private constructor(
    readonly store: DumpStore,
    /** bank -> [file, size] */
    readonly banks: Map<number, [string, number]>,
  ) {}

  static async open(store: DumpStore): Promise<DumpReader> {
    const names = await store.list();
    const banks = new Map<number, [string, number]>();
    const add = async (name: string, bank: number, replace: boolean) => {
      if (Number.isNaN(bank) || (!replace && banks.has(bank))) return;
      banks.set(bank, [name, (await store.size(name)) ?? 0]);
    };
    for (const n of names.filter(isBankBin)) await add(n, parseInt(n.slice(5, -4), 10), true);
    for (const n of names.filter(isBankPart)) await add(n, parseInt((n.split("_")[1] ?? "").split(".")[0] ?? "", 10), false);
    if (!banks.size) throw new StoreError(`no bank_NN.bin files in ${store.label}`);
    return new DumpReader(store, banks);
  }

  private async bank(b: number): Promise<Uint8Array> {
    let data = this.cache.get(b);
    if (!data) {
      const [name] = this.banks.get(b) as [string, number];
      data = await this.store.read(name);
      this.cache.set(b, data);
    }
    return data;
  }

  read = async (off: number, n: number): Promise<Uint8Array> => {
    const out = new Uint8Array(Math.max(n, 0));
    let at = 0;
    while (n > 0) {
      const b = Math.floor(off / BANK_BYTES);
      const within = off % BANK_BYTES;
      const known = this.banks.get(b);
      if (!known || within >= known[1]) {
        throw new DumpEOF(`flash 0x${off.toString(16)} not in the dump (bank ${b})`);
      }
      const data = await this.bank(b);
      const take = Math.min(n, data.length - within);
      out.set(data.subarray(within, within + take), at);
      at += take;
      off += take;
      n -= take;
    }
    return out;
  };
}

/** What a store holds, bank by bank: whole, partly read (bytes so far), or nothing. */
export interface DumpStatus {
  banks: { bank: number; state: "done" | "part" | "none"; bytes: number }[];
  done: number;
  bytes: number;
  sums: boolean;
}

export async function dumpStatus(store: DumpStore): Promise<DumpStatus> {
  const names = new Set(await store.list());
  const banks: DumpStatus["banks"] = [];
  let bytes = 0;
  for (let b = 0; b < NUM_BANKS; b++) {
    const bin = names.has(binName(b)) ? await store.size(binName(b)) : null;
    if (bin === BANK_BYTES) {
      banks.push({ bank: b, state: "done", bytes: bin });
      bytes += bin;
      continue;
    }
    const part = names.has(partName(b)) ? ((await store.size(partName(b))) ?? 0) : null;
    banks.push({ bank: b, state: part === null ? "none" : "part", bytes: part ?? 0 });
    bytes += part ?? 0;
  }
  return { banks, done: banks.filter((x) => x.state === "done").length, bytes, sums: names.has(SUMS) };
}
