/**
 * A plain ustar archive, built in the page (no library): the ROM backup as one download when the browser cannot
 * write a folder, and a sound's WAVs together. Files only; names up to 100 bytes, sizes up to 8 GB.
 */
const BLOCK = 512;

function octal(n: number, width: number): string {
  return n.toString(8).padStart(width - 1, "0") + "\0";
}

export function tarHeader(name: string, size: number, mtime: number): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const put = (s: string, at: number) => {
    for (let i = 0; i < s.length; i++) h[at + i] = s.charCodeAt(i) & 0xff;
  };
  if (name.length > 100) throw new RangeError(`tar: name longer than 100 bytes: ${name}`);
  put(name, 0);
  put(octal(0o644, 8), 100);
  put(octal(0, 8), 108);
  put(octal(0, 8), 116);
  put(octal(size, 12), 124);
  put(octal(Math.floor(mtime), 12), 136);
  put("        ", 148); // the checksum field counts as spaces
  put("0", 156);
  put("ustar\0", 257);
  put("00", 263);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

/** The archive's parts, in order (hand them to `new Blob(parts)`, so 32 MB is never copied into one array). */
export function tarParts(files: { name: string; data: Uint8Array }[], mtime = Date.now() / 1000): Uint8Array[] {
  const parts: Uint8Array[] = [];
  for (const f of files) {
    parts.push(tarHeader(f.name, f.data.length, mtime), f.data);
    const pad = (BLOCK - (f.data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(2 * BLOCK));
  return parts;
}

/** Read a ustar archive back (for tests): name -> bytes. */
export function untar(data: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (let at = 0; at + BLOCK <= data.length; ) {
    const h = data.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) break;
    let name = "";
    for (let i = 0; i < 100 && h[i]; i++) name += String.fromCharCode(h[i] as number);
    let size = "";
    for (let i = 124; i < 135; i++) size += String.fromCharCode(h[i] as number);
    const n = parseInt(size, 8);
    out.set(name, data.slice(at + BLOCK, at + BLOCK + n));
    at += BLOCK + Math.ceil(n / BLOCK) * BLOCK;
  }
  return out;
}

/** One regular file in an archive: its path as stored (a ustar prefix joined on) and its bytes (a view, not a copy). */
export interface TarEntry {
  path: string;
  data: Uint8Array;
}

function field(h: Uint8Array, at: number, len: number): string {
  let s = "";
  for (let i = at; i < at + len && h[i]; i++) s += String.fromCharCode(h[i] as number);
  return s;
}

/**
 * Read an archive someone picked: ustar, old-style tar, GNU tar and a macOS tar (pax headers). Only regular files
 * come back; folders, links and pax or GNU extra headers are passed over, a pax or GNU long name is applied to the
 * file after it. Throws a RangeError, in words, on anything that is not a whole tar.
 */
export function readTar(data: Uint8Array): TarEntry[] {
  const out: TarEntry[] = [];
  let longName: string | null = null;
  let at = 0;
  for (;;) {
    if (at + BLOCK > data.length) {
      if (at === 0) throw new RangeError("not a tar archive (too short)");
      break; // no end blocks: some writers leave them out
    }
    const h = data.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] as number);
    const want = parseInt(field(h, 148, 8).trim(), 8);
    if (!(want === sum)) throw new RangeError(at === 0 ? "not a tar archive" : "the tar archive is damaged (a header's checksum is wrong)");
    const size = parseInt(field(h, 124, 12).trim() || "0", 8);
    if (!Number.isFinite(size) || size < 0) throw new RangeError("the tar archive is damaged (a size can't be read)");
    const start = at + BLOCK;
    if (start + size > data.length) throw new RangeError("the tar archive is cut short");
    const body = data.subarray(start, start + size);
    const type = String.fromCharCode(h[156] as number);
    at = start + Math.ceil(size / BLOCK) * BLOCK;
    if (type === "x") {
      // pax: "len path=value\n" records; only the path is used
      const text = new TextDecoder().decode(body);
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(text);
      if (m) longName = m[1] as string;
      continue;
    }
    if (type === "L") {
      longName = new TextDecoder().decode(body).replace(/\0+$/, "");
      continue;
    }
    const name = longName ?? (field(h, 257, 6) === "ustar" && h[345] ? `${field(h, 345, 155)}/${field(h, 0, 100)}` : field(h, 0, 100));
    longName = null;
    if (type !== "0" && type !== "\0" && type !== "7") continue; // folders, links, global headers ...
    out.push({ path: name, data: body });
  }
  return out;
}
