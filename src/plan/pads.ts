/** A pad's file and what it is, for a Drum Set of the owner's own samples. */
import { readWav, type WavInfo } from "../formats/wavread";

export const RATE = 22050;

/** One pad's file as the user gave it, and (when converted) what the page made of it. */
export interface PadEntry {
  name: string;
  /** The bytes the bank is built from: the file as given, or its conversion. */
  bytes: Uint8Array;
  /** The file as given (kept so a conversion can be undone). */
  original: Uint8Array;
  /** The WAV's format, or null when it is not a WAV the builder takes as it is. */
  info: WavInfo | null;
  /** Why it can't go in as it is ("not a 16-bit PCM WAV: ..."), or null. */
  problem: string | null;
  /** Converted in this browser with WebAudio (not parity-checked). */
  converted: boolean;
  /** Not audio at all (a text file, say): no conversion is offered. */
  unreadable?: boolean;
}

export function padEntry(name: string, bytes: Uint8Array, original = bytes, converted = false): PadEntry {
  let info: WavInfo | null = null;
  let problem: string | null = null;
  let unreadable = false;
  try {
    info = readWav(bytes);
    if (info.sampwidth !== 2) problem = `${8 * info.sampwidth}-bit: the SR-18 takes 16-bit samples`;
    else if (!info.frames) problem = "it holds no sound";
    else if (info.channels !== 1)
      problem = "stereo: written as it is, it played at half pitch with its channels mixed on a unit; convert it to mono";
  } catch {
    if (looksLikeAudio(original)) problem = "not a 16-bit WAV: it needs converting";
    else {
      problem = "not audio this page can read";
      unreadable = true;
    }
  }
  return { name, bytes, original, info: problem ? null : info, problem, converted, unreadable };
}

/** Whether a file starts like a sound file a browser may decode (WAV, AIFF, MP3, FLAC, Ogg, MP4/M4A). */
export function looksLikeAudio(b: Uint8Array): boolean {
  const ascii = (at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
  if (b.length < 12) return false;
  const head = ascii(0, 4);
  if (head === "RIFF" || head === "FORM" || head === "fLaC" || head === "OggS" || ascii(0, 3) === "ID3") return true;
  if (ascii(4, 4) === "ftyp") return true;
  return b[0] === 0xff && ((b[1] as number) & 0xe0) === 0xe0; // an MPEG audio frame
}

/** Step 4's pads: 1-12 are the DRUM bank, 13-24 the PERC bank, on the same twelve physical pads. */
export function padBank(pad: number): { bank: "DRUM" | "PERC"; n: number } {
  return { bank: pad <= 12 ? "DRUM" : "PERC", n: ((pad - 1) % 12) + 1 };
}

/** A rate other than 22050 Hz (mono): it goes in as it is and plays at its own pitch (11025 Hz tried on a unit,
 * 24 Dec 2026); converting is offered, not needed. Stereo is a `problem` above. */
export function otherRate(e: PadEntry): boolean {
  return !!e.info && e.info.rate !== RATE;
}

export function kb(n: number): string {
  return `${Math.round(n / 1024)} KB`;
}

export function secs(e: PadEntry): string {
  return e.info && e.info.rate ? `${(e.info.frames / e.info.rate).toFixed(2)} s` : "";
}

/** The Drum Set's name as the builder will store it: upper case, up to 8 ASCII characters. */
export function setName(raw: string): string {
  return raw.toUpperCase().replace(/[^\x20-\x7e]/g, "").slice(0, 8);
}

export const kitLabel = (kit: number): string => `U${String(kit).padStart(2, "0")}`;
