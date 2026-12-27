/**
 * The browser's own file system for a site (Origin Private File System) as far as the page uses it, and the worker that
 * writes to it, in this process: every page at one address has the same one. As in a browser, a file that one worker has
 * open for writing can't be opened by another, renamed or removed.
 */
class Gone extends DOMException { constructor(name: string) { super(`${name} isn't there`, "NotFoundError"); } }
class Taken extends DOMException { constructor(name: string) { super(`${name} is open`, "NoModificationAllowedError"); } }

class FakeFile {
  readonly kind = "file";
  data = new Uint8Array(0);
  open = false;
  constructor(public name: string, private readonly dir: FakeDir, canMove: boolean) {
    if (canMove)
      (this as unknown as { move: unknown }).move = async (to: string) => {
        if (this.open) throw new Taken(this.name);
        this.dir.items.delete(this.name);
        this.name = to;
        this.dir.items.set(to, this);
      };
  }
  async getFile() {
    const d = this.data.slice();
    return { size: d.length, arrayBuffer: async () => d.buffer, slice: (a: number, b: number) => ({ arrayBuffer: async () => d.slice(a, b).buffer }) };
  }
  async createSyncAccessHandle() {
    if (this.open) throw new Taken(this.name);
    this.open = true;
    const alive = () => { if (!this.open) throw new DOMException("closed", "InvalidStateError"); };
    return {
      read: (buf: Uint8Array, { at }: { at: number }) => (alive(), buf.set(this.data.subarray(at, at + buf.length)), Math.min(buf.length, this.data.length - at)),
      write: (buf: Uint8Array, { at }: { at: number }) => {
        alive();
        if (at + buf.length > this.data.length) { const g = new Uint8Array(at + buf.length); g.set(this.data); this.data = g; }
        this.data.set(buf, at);
        return buf.length;
      },
      truncate: (n: number) => { alive(); const g = new Uint8Array(n); g.set(this.data.subarray(0, n)); this.data = g; },
      getSize: () => (alive(), this.data.length),
      flush: () => alive(),
      close: () => void (this.open = false),
    };
  }
}
class FakeDir {
  readonly kind = "directory";
  readonly items = new Map<string, FakeFile | FakeDir>();
  constructor(readonly name: string, private readonly canMove: boolean) {}
  async getDirectoryHandle(name: string, { create = false } = {}) {
    let d = this.items.get(name);
    if (!d && create) this.items.set(name, (d = new FakeDir(name, this.canMove)));
    if (!(d instanceof FakeDir)) throw new Gone(name);
    return d;
  }
  async getFileHandle(name: string, { create = false } = {}) {
    let f = this.items.get(name);
    if (!f && create) this.items.set(name, (f = new FakeFile(name, this, this.canMove)));
    if (!(f instanceof FakeFile)) throw new Gone(name);
    return f;
  }
  async removeEntry(name: string) {
    const x = this.items.get(name);
    if (!x) throw new Gone(name);
    const open = (y: FakeFile | FakeDir): boolean => (y instanceof FakeFile ? y.open : [...y.items.values()].some(open));
    if (open(x)) throw new Taken(name);
    this.items.delete(name);
  }
  async *entries() {
    yield* [...this.items];
  }
  /** Every file, by its path. */
  all(at = ""): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    for (const [n, x] of this.items) if (x instanceof FakeFile) out.set(at + n, x.data); else for (const [k, v] of x.all(`${at}${n}/`)) out.set(k, v);
    return out;
  }
}

/** Puts it all in place; returns the root folder and what takes it away. `canMove`: Firefox's files can't be renamed. */
export function fakeBrowserFiles(canMove = true): { root: FakeDir; end(): void } {
  const root = new FakeDir("", canMove);
  let turn: Promise<unknown> = Promise.resolve();
  type Scope = { onmessage?: (e: { data: unknown }) => Promise<void>; postMessage?: (m: unknown) => void };
  class FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    private readonly scope: Scope = { postMessage: (m) => { const data = structuredClone(m); setTimeout(() => this.onmessage?.({ data }), 0); } };
    constructor(url: URL) {
      turn = turn.then(async () => ((globalThis as unknown as { self: unknown }).self = this.scope, await import(/* @vite-ignore */ url.pathname)));
    }
    postMessage(m: unknown) {
      const data = structuredClone(m);
      turn = turn.then(() => ((globalThis as unknown as { self: unknown }).self = this.scope, this.scope.onmessage?.({ data })));
    }
    terminate() {}
  }
  const was = { Worker: globalThis.Worker, self: globalThis.self, storage: (navigator as unknown as { storage?: unknown }).storage };
  (globalThis as unknown as { Worker: unknown }).Worker = FakeWorker;
  Object.defineProperty(navigator, "storage", { value: { getDirectory: async () => root, persist: async () => true, persisted: async () => false }, configurable: true });
  return {
    root,
    end() {
      Object.assign(globalThis, { Worker: was.Worker, self: was.self });
      Object.defineProperty(navigator, "storage", { value: was.storage, configurable: true });
    },
  };
}
/** The browser's small storage, one for both pages. */
export function fakeStorage(): Map<string, string> {
  const m = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }, configurable: true });
  return m;
}
