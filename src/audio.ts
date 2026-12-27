/** Sound in the page: a sample of a backup, or of the unit, and the Demo unit's pads. */
import type { Sample } from "./rom/soundrom";

let audio: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;

let onPlaying: ((id: string | null) => void) | null = null;
/** Tell `fn` when the sample playing changes (its id, or null when it ends); null: nobody. */
export const tellPlaying = (fn: typeof onPlaying) => void (onPlaying = fn);

/**
 * The page's one AudioContext (the Sounds tab and the Demo unit's pads share it), made at the first sound. Null where
 * the browser has none, and before the page has had a user gesture: browsers start sound only after one.
 */
export function audioContext(): AudioContext | null {
  if (!audio) {
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return null;
    const ua = (globalThis.navigator as (Navigator & { userActivation?: { hasBeenActive: boolean } }) | undefined)?.userActivation;
    if (ua && !ua.hasBeenActive) return null;
    audio = new AC();
  }
  if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  return audio;
}

/** A sample's 16-bit PCM (little-endian, interleaved) as an AudioBuffer; null when it holds no frames. */
export function pcmBuffer(ctx: BaseAudioContext, s: Sample, pcm: Uint8Array): AudioBuffer | null {
  const ch = s.channels || 1;
  const frames = Math.floor(pcm.length / (2 * ch));
  if (!frames || !s.rate) return null;
  const buf = ctx.createBuffer(ch, frames, s.rate);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let c = 0; c < ch; c++) {
    const out = buf.getChannelData(c);
    for (let i = 0; i < frames; i++) out[i] = view.getInt16(2 * (i * ch + c), true) / 32768;
  }
  return buf;
}

/** Play a sample's 16-bit PCM once (one at a time: a new one stops the last; its ▶ shows it). */
export function play(s: Sample, pcm: Uint8Array): void {
  const ctx = audioContext();
  if (!ctx) return;
  playing?.stop();
  const buf = pcmBuffer(ctx, s, pcm);
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.onended = () => {
    if (playing === src) {
      playing = null;
      onPlaying?.(null);
    }
  };
  src.start();
  playing = src;
  onPlaying?.(s.id);
}

/** Play a buffer once over whatever sounds (a pad hit: hits overlap, as on the unit). False when nothing could play. */
export function playOver(buf: AudioBuffer | null): boolean {
  const ctx = audioContext();
  if (!ctx || !buf) return false;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  return true;
}
