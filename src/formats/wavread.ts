/**
 * WAV in: a RIFF reader that takes what Python's `wave` module takes and reads what it reads (16-bit PCM is the only
 * width the SR-18 sample record carries), and `sampleBlob`, the SR-18's 12-byte sample header + PCM from a WAV.
 * Port of jtx-remote `sr18_writer.sample_blob` and `sr18_bank._wav_info`; vectors/wav_in.json holds it to the
 * Python on mono, stereo, other rates, odd sizes, extra chunks, a data chunk that claims more than is there, other
 * widths and too-long samples.
 *
 * As `wave` does: chunks before `fmt ` and between it and `data` are skipped (odd sizes padded), anything but
 * format tag 1 (PCM) is refused, the frame count is the data chunk's size over the frame size (a part frame at the
 * end is dropped from the count), and the PCM is what the file holds of the data chunk, up to that count.
 *
 * `toMono22k` (opt-in, NOT parity-checked) converts any file the browser can decode to 22050 Hz mono 16-bit with
 * WebAudio; it is kept out of the parity path.
 */
import { WriteError } from "../write/stub";
import { wavBytes } from "./wav";

export class WavError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "WavError";
  }
}

export interface WavInfo {
  channels: number;
  rate: number;
  /** Bytes per sample ((bits + 7) / 8). */
  sampwidth: number;
  /** The data chunk's size over the frame size. */
  frames: number;
  /** The data chunk's bytes as the file holds them, up to `frames` frames. */
  pcm: Uint8Array;
}

const id = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));
const u32 = (b: Uint8Array, at: number) =>
  ((b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16) | ((b[at + 3] as number) << 24)) >>> 0;
const u16 = (b: Uint8Array, at: number) => (b[at] as number) | ((b[at + 1] as number) << 8);

/** Read a WAV as Python's `wave.open(...)` does: its format, frame count and PCM. Throws WavError where wave fails. */
export function readWav(file: Uint8Array): WavInfo {
  if (file.length < 8) throw new WavError("not a WAV file: too short");
  if (id(file, 0) !== "RIFF") throw new WavError("file does not start with RIFF id");
  const end = Math.min(file.length, 8 + u32(file, 4)); // reads stop at the RIFF chunk's end
  if (end - 8 < 4 || id(file, 8) !== "WAVE") throw new WavError("not a WAVE file");
  let at = 12;
  let fmt: { channels: number; rate: number; sampwidth: number } | null = null;
  while (end - at >= 8) {
    const name = id(file, at);
    const size = u32(file, at + 4);
    const body = at + 8;
    if (name === "fmt ") {
      const avail = Math.min(size, end - body);
      if (avail < 14) throw new WavError("fmt chunk too short");
      const tag = u16(file, body);
      const channels = u16(file, body + 2);
      const rate = u32(file, body + 4);
      if (tag !== 1) throw new WavError(`unknown format: ${tag}`);
      if (avail < 16) throw new WavError("fmt chunk too short");
      const sampwidth = Math.floor((u16(file, body + 14) + 7) / 8);
      if (!sampwidth) throw new WavError("bad sample width");
      if (!channels) throw new WavError("bad # of channels");
      fmt = { channels, rate, sampwidth };
    } else if (name === "data") {
      if (!fmt) throw new WavError("data chunk before fmt chunk");
      const frames = Math.floor(size / (fmt.channels * fmt.sampwidth));
      const n = Math.min(frames * fmt.channels * fmt.sampwidth, size, Math.max(0, end - body));
      return { ...fmt, frames, pcm: file.slice(body, body + n) };
    }
    const next = body + size + (size % 2);
    if (next > end + (size % 2)) throw new WavError(`chunk ${JSON.stringify(name)} runs past the end of the file`);
    at = next;
  }
  throw new WavError("fmt chunk and/or data chunk missing");
}

/** The SR-18's sample record from a WAV: u32 frames, u16 rate, u8 channels, u8 2, u32 0xFFFFFFFF (no loop), PCM. */
export function sampleBlob(name: string, file: Uint8Array, maxLen: number): Uint8Array {
  const w = readWav(file);
  if (w.sampwidth !== 2) throw new WriteError(`${name}: must be 16-bit`);
  if (w.rate > 0xffff || w.channels > 0xff || w.frames > 0xffffffff) throw new WavError(`${name}: rate or channels too big for the header`);
  const blob = new Uint8Array(12 + w.pcm.length);
  const n = w.frames;
  blob.set([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, n >>> 24, w.rate & 0xff, w.rate >>> 8, w.channels, 2, 0xff, 0xff, 0xff, 0xff]);
  blob.set(w.pcm, 12);
  if (blob.length > maxLen) throw new WriteError(`${name}: ${blob.length} B is more than its slot's ${maxLen} B`);
  return blob;
}

/** (rate, channels, frames), as `sr18_bank._wav_info`. */
export function wavInfo(file: Uint8Array): [number, number, number] {
  const w = readWav(file);
  return [w.rate, w.channels, w.frames];
}

/**
 * Opt-in, NOT parity-checked: any audio file the browser decodes, as a 22050 Hz mono 16-bit WAV (WebAudio's own
 * resampler; channels averaged). It halves a 44.1 kHz sample's size; the SR-18's factory samples are 22050 Hz mono.
 */
export async function toMono22k(file: Uint8Array): Promise<Uint8Array> {
  const RATE = 22050;
  const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Offline) throw new WavError("this browser has no WebAudio to convert with");
  const probe = new Offline(1, 1, RATE);
  const decoded = await probe.decodeAudioData(file.slice().buffer);
  const frames = Math.max(1, Math.ceil(decoded.duration * RATE));
  const ctx = new Offline(1, frames, RATE);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.connect(ctx.destination); // a mono destination down-mixes the channels
  src.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  const pcm = new Uint8Array(out.length * 2);
  for (let i = 0; i < out.length; i++) {
    const v = Math.max(-32768, Math.min(32767, Math.round((out[i] as number) * 32767)));
    pcm[2 * i] = v & 0xff;
    pcm[2 * i + 1] = (v >> 8) & 0xff;
  }
  return wavBytes(pcm, RATE, 1, 16);
}
