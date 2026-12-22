/**
 * OpfsStore: a DumpStore in the browser's Origin Private File System, one folder per unit label. The page's side
 * only sends requests; opfs-worker.ts does the file work (FileSystemSyncAccessHandle needs a worker). Not covered
 * by the tests (Node has no OPFS): the tests run the same code paths against MemoryStore.
 */
import type { DumpStore, Stores } from "./dumpstore";

export type OpfsRequest =
  | { op: "labels" }
  | { op: "removeLabel"; label: string }
  | { op: "release"; label: string }
  | { op: "exists"; label: string }
  | { op: "list"; label: string }
  | { op: "size"; label: string; name: string }
  | { op: "read"; label: string; name: string; off?: number; n?: number }
  | { op: "write"; label: string; name: string; off: number; data: Uint8Array }
  | { op: "touch"; label: string; name: string }
  | { op: "put"; label: string; name: string; data: Uint8Array }
  | { op: "truncate"; label: string; name: string; n: number }
  | { op: "rename"; label: string; from: string; to: string }
  | { op: "remove"; label: string; name: string };

export function opfsSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof Worker !== "undefined" // FileSystemSyncAccessHandle exists in workers only, so it can't be seen from here
  );
}

class Rpc {
  private worker: Worker | null = null;
  private broken: Error | null = null;
  private next = 1;
  private waiting = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void }>();

  call<T>(req: OpfsRequest): Promise<T> {
    if (this.broken) return Promise.reject(this.broken);
    if (!this.worker) {
      this.worker = new Worker(new URL("./opfs-worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (ev: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
        const w = this.waiting.get(ev.data.id);
        if (!w) return;
        this.waiting.delete(ev.data.id);
        if (ev.data.error !== undefined) w.fail(new Error(ev.data.error));
        else w.ok(ev.data.result);
      };
      // A worker that cannot start (or dies) would otherwise leave every request waiting for ever.
      this.worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault();
        this.broken = new Error(`the browser's file store stopped working (${ev.message || "its worker failed"})`);
        for (const w of this.waiting.values()) w.fail(this.broken);
        this.waiting.clear();
      };
    }
    const id = this.next++;
    return new Promise<T>((ok, fail) => {
      this.waiting.set(id, { ok: ok as (v: unknown) => void, fail });
      (this.worker as Worker).postMessage({ id, req });
    });
  }
}

const rpc = new Rpc();

export class OpfsStore implements DumpStore {
  constructor(readonly label: string) {}
  exists() {
    return rpc.call<boolean>({ op: "exists", label: this.label });
  }
  list() {
    return rpc.call<string[]>({ op: "list", label: this.label });
  }
  size(name: string) {
    return rpc.call<number | null>({ op: "size", label: this.label, name });
  }
  read(name: string, off?: number, n?: number) {
    return rpc.call<Uint8Array>({ op: "read", label: this.label, name, off, n });
  }
  write(name: string, off: number, data: Uint8Array) {
    return rpc.call<void>({ op: "write", label: this.label, name, off, data });
  }
  touch(name: string) {
    return rpc.call<void>({ op: "touch", label: this.label, name });
  }
  put(name: string, data: Uint8Array) {
    return rpc.call<void>({ op: "put", label: this.label, name, data });
  }
  truncate(name: string, n: number) {
    return rpc.call<void>({ op: "truncate", label: this.label, name, n });
  }
  rename(from: string, to: string) {
    return rpc.call<void>({ op: "rename", label: this.label, from, to });
  }
  remove(name: string) {
    return rpc.call<void>({ op: "remove", label: this.label, name });
  }
  /** Close the files the worker holds open (after a run), so another tab can read them. */
  release() {
    return rpc.call<void>({ op: "release", label: this.label });
  }
}

export class OpfsStores implements Stores {
  readonly kind = "opfs" as const;
  labels() {
    return rpc.call<string[]>({ op: "labels" });
  }
  open(label: string): OpfsStore {
    return new OpfsStore(label);
  }
  removeLabel(label: string) {
    return rpc.call<void>({ op: "removeLabel", label });
  }
}
