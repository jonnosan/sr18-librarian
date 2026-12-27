/** Which firmware answered: the page knows V2.07 and nothing else, and sends an unknown build nothing but the question. */
import type { Identity, PingState } from "./monitor";

/** The parts of the page a firmware build can be offered (Firmware, the MIDI log and Help are always there). */
export type Feature = "panel" | "sounds" | "drumsets" | "backup";

export interface Build {
  /** What the monitor's ping answers: [version, signature]. */
  ver: number;
  sig: number;
  /** Its name in words, as the unit shows it at start-up (SYSTEM SETUP held). */
  name: string;
  /** What the page offers on it. */
  offers: ReadonlySet<Feature>;
}

/**
 * The firmware builds the page knows, by the monitor's ping answer. V2.07 answers only its version and signature
 * (no list of what it can do), so this table says what each build has. An answer that is not here is an unknown
 * build: the page says so and doesn't guess.
 */
export const KNOWN_BUILDS: readonly Build[] = [
  { ver: 0x01, sig: 0x4d, name: "V2.07", offers: new Set<Feature>(["panel", "sounds", "drumsets", "backup"]) },
];

/** The known build that answered so, or null (an unknown build, an error, no answer). */
export function buildOf(s: PingState | null): Build | null {
  return s?.state === "ok" ? (KNOWN_BUILDS.find((b) => b.ver === s.ver && b.sig === s.sig) ?? null) : null;
}

/** Which product the unit runs as (one read of the app's product byte), or why it could not be read. */
export type Found = { ok: true; id: Identity } | { ok: false; message: string };

/**
 * Whether the XR20 notes apply: the byte says XR20, or it is neither 0 nor 1 (the firmware treats any non-zero value
 * as an XR20). The notes are all it changes: no step is gated on it.
 */
export const isXr20 = (f: Found | null): boolean => !!f && f.ok && f.id.key !== "sr18";
/** The product as the page shows it, e.g. "Akai XR20" or "unknown (byte 7)". */
export const productText = (f: Found | null): string | null => (f ? (f.ok ? f.id.product : "product not read") : null);
