/**
 * WAV out: raw PCM with a RIFF header, and the `smpl` chunk a sampler reads (root key, one forward loop). Port of
 * jtx-remote `formats/_wav.py` and of `sr18_cli._save_wav`, byte for byte (vectors/wav.json, vectors/soundrom.json).
 */
import type { Sample } from "../rom/soundrom";

function u32s(vs: number[]): number[] {
  const out: number[] = [];
  for (const v of vs) {
    const x = v >>> 0;
    out.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff);
  }
  return out;
}

function u16s(vs: number[]): number[] {
  const out: number[] = [];
  for (const v of vs) out.push(v & 0xff, (v >>> 8) & 0xff);
  return out;
}

/** Python's round(): halves go to the even neighbour. */
export function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** The body of a `smpl` chunk: root key, its fraction of a semitone, and one forward loop [first, last] frame. */
export function smplChunk(rate: number, root = 60, fraction = 0, loop: [number, number] | null = null): Uint8Array {
  const loops = loop ? [[0, 0, loop[0], loop[1], 0, 0]] : [];
  return Uint8Array.from([
    ...u32s([0, 0, pyRound(1e9 / rate), root, fraction, 0, 0, loops.length, 0]),
    ...loops.flatMap((lp) => u32s(lp)),
  ]);
}

/**
 * Raw PCM with a RIFF header around it (a plain 16-byte fmt chunk). `pad` adds the pad byte after an odd-length
 * data chunk (not counted in the RIFF size, as the Python does); `smpl` goes between fmt and data.
 */
export function wavBytes(
  data: Uint8Array,
  rate: number,
  channels: number,
  bits: number,
  opts: { pad?: boolean; smpl?: Uint8Array | null } = {},
): Uint8Array {
  const width = Math.floor(bits / 8) * channels;
  const fmt = [...u16s([1, channels]), ...u32s([rate, rate * width]), ...u16s([width, bits])];
  const smpl = opts.smpl;
  const extra = smpl && smpl.length ? [...ascii("smpl"), ...u32s([smpl.length])] : [];
  const head = [...ascii("WAVEfmt "), ...u32s([16]), ...fmt, ...extra];
  const dataHead = [...ascii("data"), ...u32s([data.length])];
  const bodyLen = head.length + (extra.length ? (smpl as Uint8Array).length : 0) + dataHead.length + data.length;
  const pad = opts.pad && data.length % 2 ? 1 : 0;
  const out = new Uint8Array(8 + bodyLen + pad);
  let at = 0;
  const put = (b: ArrayLike<number>) => {
    out.set(b, at);
    at += b.length;
  };
  put([...ascii("RIFF"), ...u32s([bodyLen])]);
  put(head);
  if (extra.length) put(smpl as Uint8Array);
  put(dataHead);
  put(data);
  return out;
}

/** A factory sample as `jtx-remote sr18 get-sample` writes it: 16-bit, root 60, its loop (to the last frame). */
export function sampleWav(s: Sample, pcm: Uint8Array): Uint8Array {
  const smpl = s.loop !== null ? smplChunk(s.rate as number, 60, 0, [s.loop, (s.nsamples || 1) - 1]) : null;
  return wavBytes(pcm, s.rate as number, s.channels as number, 16, { smpl });
}
