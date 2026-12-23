/**
 * SHA256SUMS: written when all 32 banks are in, checked before a dump is trusted. Port of jtx-remote
 * `sr18_download.verify_sha256sums` (the same notes, word for word) and of `sr18_cli._safety_copy` (the same
 * decisions; the page words its own refusals). SHA-256 by crypto.subtle.
 */
import { NUM_BANKS, SUMS, binName, isBankBin, isBankPart, type DumpStore } from "./dumpstore";

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data as BufferSource));
  let s = "";
  for (const b of d) s += b.toString(16).padStart(2, "0");
  return s;
}

/** Python's str.splitlines(). */
export function splitlines(text: string): string[] {
  const out = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

const PY_SPACE = /^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g;

function strip(s: string): string {
  return s.replace(PY_SPACE, "");
}

/** The SHA256SUMS text for the store's bank files (sorted, `sha  name` lines), as dump_rom writes it. */
export async function sumsText(store: DumpStore): Promise<string> {
  let text = "";
  for (const name of (await store.list()).filter(isBankBin)) {
    text += `${await sha256Hex(await store.read(name))}  ${name}\n`;
  }
  return text;
}

/**
 * [ok, note]. With no SHA256SUMS: [true, "no SHA256SUMS present …"] (the caller decides whether to require it).
 * Otherwise every listed file is hashed; the first missing or wrong one makes it [false, note].
 */
export async function verifySha256Sums(store: DumpStore): Promise<[boolean, string]> {
  if ((await store.size(SUMS)) === null) return [true, "no SHA256SUMS present (dump integrity not checked)"];
  const text = new TextDecoder().decode(await store.read(SUMS));
  let n = 0;
  for (const raw of splitlines(text)) {
    const line = strip(raw);
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("  ");
    const want = at < 0 ? line : line.slice(0, at);
    const name = (at < 0 ? "" : strip(line.slice(at + 2))) || want;
    if ((await store.size(name)) === null) return [false, `SHA256SUMS lists ${name} but it is missing`];
    if ((await sha256Hex(await store.read(name))) !== want) {
      return [false, `${name} hash mismatch (dump is corrupt or stale)`];
    }
    n++;
  }
  return [true, `SHA256SUMS: ${n} file(s) verified`];
}

export type Safety =
  | { ok: true; note: string }
  | { ok: false; reason: "no-dump" | "missing" | "empty" }
  | { ok: false; reason: "unfinished"; done: number }
  | { ok: false; reason: "checksums"; note: string }
  | { ok: false; reason: "uncovered"; missing: string[] };

/**
 * Is this a complete copy of the factory sound ROM that passes its SHA256SUMS (the only way back)? Every write to
 * the unit is gated on it, as jtx-remote's `_safety_copy` gates install, factory-rom and build-recovery.
 */
export async function safetyCopy(store: DumpStore | null): Promise<Safety> {
  if (!store) return { ok: false, reason: "no-dump" };
  const exists = await store.exists();
  const names = exists ? await store.list() : [];
  if (!names.includes(SUMS)) {
    const done = names.filter(isBankBin).length;
    if (exists && (done || names.some(isBankPart))) return { ok: false, reason: "unfinished", done };
    return { ok: false, reason: exists ? "empty" : "missing" };
  }
  const [ok, note] = await verifySha256Sums(store);
  if (!ok) return { ok: false, reason: "checksums", note };
  const text = new TextDecoder().decode(await store.read(SUMS));
  const listed = new Set<string>();
  for (const line of splitlines(text)) {
    if (!strip(line)) continue;
    const words = strip(line).split(/[\s\x1c-\x1f\x85]+/);
    listed.add((words[words.length - 1] ?? "").replace(/^\*+/, ""));
  }
  const missing: string[] = [];
  for (let b = 0; b < NUM_BANKS; b++) if (!listed.has(binName(b))) missing.push(binName(b));
  if (missing.length) return { ok: false, reason: "uncovered", missing };
  return { ok: true, note };
}

/** One sentence for the page. */
export function safetyText(s: Safety): string {
  if (s.ok) return `Complete: ${s.note}.`;
  switch (s.reason) {
    case "no-dump":
    case "missing":
    case "empty":
      return "No ROM backup in this browser yet. It is the only way back after a write: make one (Backup & restore, ROM backup).";
    case "unfinished":
      return `The ROM backup isn't finished (${s.done} of ${NUM_BANKS} banks). Carry on in Backup & restore: it resumes where it stopped.`;
    case "checksums":
      return `The ROM backup fails its checksums, so it is not a way back: ${s.note}.`;
    case "uncovered":
      return `SHA256SUMS does not cover ${s.missing.length} of the ${NUM_BANKS} banks (${s.missing[0]} …).`;
  }
}
