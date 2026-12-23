/**
 * Which product the unit runs as (step 1 reads the app's product byte: `SR18.identify`), and the notes an Akai XR20
 * gets. An XR20 is the same LD32 board and very likely runs the same app; the page allows it everything an SR-18 gets,
 * untested on a unit (claim `xr20` in src/tested.ts).
 */
import type { Identity } from "../core/monitor";
import { IfUntested, Untested } from "./Untested";

/** What step 1 found: the identity, or why it could not be read. */
export type Found = { ok: true; id: Identity } | { ok: false; message: string };

/** "Akai XR20:" and its untested tag (gone once the `xr20` claim is tested), to start each XR20 note. */
export function Xr20Lead() {
  return (
    <>
      <b>Akai XR20:</b> <Untested claim="xr20" />
    </>
  );
}
export const XR20_FACTORY =
  "Its factory sounds differ, so the built-in factory table (SOUNDROM V1.06d, an SR-18's) won't match — the check " +
  "uses this unit's own ROM backup.";
export const XR20_FIRMWARE =
  "Building V2.07 still needs Alesis' SR-18 1.02 update file, checked by SHA-256. Whether the XR20's own update file " +
  "is the same is unconfirmed.";

/**
 * Whether the XR20 notes apply: the byte says XR20, or it is neither 0 nor 1 (the firmware treats any non-zero value
 * as an XR20). The notes are all it changes: no step is gated on it.
 */
export function isXr20(found: Found | null): boolean {
  return !!found && found.ok && found.id.key !== "sr18";
}

/** The product as step 1 shows it, e.g. "Akai XR20" or "unknown (byte 7)". */
export function productText(found: Found | null): string | null {
  if (!found) return null;
  return found.ok ? found.id.product : "product not read";
}

/** The XR20 note: shown on every step once step 1 has found one; `factory` adds the factory-table sentence. */
export function Xr20Note(props: { found: Found | null; factory?: boolean; firmware?: boolean }) {
  if (!isXr20(props.found)) return null;
  return (
    <p class="note xr20" role="note">
      <Xr20Lead /> Every step works on it as on an SR-18 (same board, very likely the same firmware)
      <IfUntested claim="xr20">, but none has been tried on an XR20</IfUntested>.{props.factory ? ` ${XR20_FACTORY}` : ""}
      {props.firmware ? ` ${XR20_FIRMWARE}` : ""}
    </p>
  );
}
