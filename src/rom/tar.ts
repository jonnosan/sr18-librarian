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
