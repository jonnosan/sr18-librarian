/**
 * The OPFS side of OpfsStore: every file operation on the ROM backups runs here, through
 * FileSystemSyncAccessHandle (synchronous, and only available in a worker), so a 16 KB piece is written and
 * flushed in place without rewriting the file. Handles stay open per file while it is being written and are closed
 * before a rename or a removal. Layout: <OPFS root>/sr18-rom/<label>/bank_NN.bin | bank_NN.part | SHA256SUMS.
 */
import type { OpfsRequest } from "./opfs";

/** The parts of FileSystemSyncAccessHandle used here (TypeScript's DOM lib leaves it to the worker lib). */
interface FileSystemSyncAccessHandle {
  read(buf: Uint8Array, opts: { at: number }): number;
  write(buf: Uint8Array, opts: { at: number }): number;
  truncate(n: number): void;
  getSize(): number;
  flush(): void;
  close(): void;
}

const ROOT = "sr18-rom";
const handles = new Map<string, FileSystemSyncAccessHandle>();
/** Handles being opened: a second request for the same file waits for the first (a sync handle is exclusive). */
const opening = new Map<string, Promise<FileSystemSyncAccessHandle | null>>();

async function root(): Promise<FileSystemDirectoryHandle> {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
}

async function folder(label: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (await root()).getDirectoryHandle(label, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && e.name === "NotFoundError") return null;
    throw e;
  }
}

async function fileHandle(label: string, name: string, create: boolean): Promise<FileSystemFileHandle | null> {
  const dir = await folder(label, create);
  if (!dir) return null;
  try {
    return await dir.getFileHandle(name, { create });
  } catch (e) {
    if (!create && e instanceof DOMException && e.name === "NotFoundError") return null;
    throw e;
  }
}

async function sync(label: string, name: string, create: boolean): Promise<FileSystemSyncAccessHandle | null> {
  const key = `${label}/${name}`;
  const open = handles.get(key);
  if (open) return open;
  const pending = opening.get(key);
  if (pending) return pending;
  const made = (async () => {
    const fh = await fileHandle(label, name, create);
    if (!fh) return null;
    const h = await (fh as unknown as { createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle> }).createSyncAccessHandle();
    handles.set(key, h);
    return h;
  })();
  opening.set(key, made);
  try {
    return await made;
  } finally {
    opening.delete(key);
  }
}

function close(label: string, name?: string): void {
  for (const [key, h] of handles) {
    if (name === undefined ? key.startsWith(`${label}/`) : key === `${label}/${name}`) {
      h.close();
      handles.delete(key);
    }
  }
}

function missing(name: string): Error {
  return new Error(`${name}: no such file`);
}

async function handle(r: OpfsRequest): Promise<unknown> {
  switch (r.op) {
    case "labels": {
      const out: string[] = [];
      for await (const [name, h] of (await root() as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind === "directory") out.push(name);
      }
      return out.sort();
    }
    case "removeLabel":
      close(r.label);
      await (await root()).removeEntry(r.label, { recursive: true }).catch(() => undefined);
      return null;
    case "release":
      close(r.label);
      return null;
    case "exists":
      return (await folder(r.label, false)) !== null;
    case "list": {
      const dir = await folder(r.label, false);
      if (!dir) return [];
      const out: string[] = [];
      for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind === "file") out.push(name);
      }
      return out.sort();
    }
    case "size": {
      const h = handles.get(`${r.label}/${r.name}`);
      if (h) return h.getSize();
      const fh = await fileHandle(r.label, r.name, false); // reads do not take the file's lock
      return fh ? (await fh.getFile()).size : null;
    }
    case "read": {
      const h = handles.get(`${r.label}/${r.name}`);
      if (h) {
        const size = h.getSize();
        const off = Math.min(r.off ?? 0, size);
        const buf = new Uint8Array(Math.max(0, Math.min(r.n ?? size - off, size - off)));
        h.read(buf, { at: off });
        return buf;
      }
      const fh = await fileHandle(r.label, r.name, false);
      if (!fh) throw missing(r.name);
      const file = await fh.getFile();
      const off = Math.min(r.off ?? 0, file.size);
      const end = r.n === undefined ? file.size : Math.min(file.size, off + r.n);
      return new Uint8Array(await file.slice(off, end).arrayBuffer());
    }
    case "write": {
      const h = (await sync(r.label, r.name, true)) as FileSystemSyncAccessHandle;
      h.write(r.data, { at: r.off });
      h.flush();
      return null;
    }
    case "touch":
      await sync(r.label, r.name, true);
      return null;
    case "put": {
      const h = (await sync(r.label, r.name, true)) as FileSystemSyncAccessHandle;
      h.truncate(0);
      h.write(r.data, { at: 0 });
      h.flush();
      return null;
    }
    case "truncate": {
      const h = await sync(r.label, r.name, false);
      if (!h) throw missing(r.name);
      h.truncate(r.n);
      h.flush();
      return null;
    }
    case "rename": {
      close(r.label, r.from);
      close(r.label, r.to);
      const dir = (await folder(r.label, true)) as FileSystemDirectoryHandle;
      const fh = await fileHandle(r.label, r.from, false);
      if (!fh) throw missing(r.from);
      await dir.removeEntry(r.to).catch(() => undefined);
      const movable = fh as unknown as { move?: (to: string) => Promise<void> };
      if (typeof movable.move === "function") {
        await movable.move(r.to);
      } else {
        const data = new Uint8Array(await (await fh.getFile()).arrayBuffer());
        const h = (await sync(r.label, r.to, true)) as FileSystemSyncAccessHandle;
        h.truncate(0);
        h.write(data, { at: 0 });
        h.flush();
        close(r.label, r.to);
        await dir.removeEntry(r.from);
      }
      return null;
    }
    case "remove": {
      close(r.label, r.name);
      const dir = await folder(r.label, false);
      if (dir) await dir.removeEntry(r.name).catch(() => undefined);
      return null;
    }
  }
}

self.onmessage = async (ev: MessageEvent<{ id: number; req: OpfsRequest }>) => {
  const { id, req } = ev.data;
  try {
    const result = await handle(req);
    (self as unknown as Worker).postMessage({ id, result });
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
