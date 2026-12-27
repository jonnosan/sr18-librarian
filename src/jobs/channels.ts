/**
 * Each layer's MIDI channel, as SYSTEM SETUP's page 1 has it (DRUMS, PERC, BASS: OMNI or 1-16): read from the unit, and
 * changed only when the owner picks a value, then read back.
 *
 * Mirrors jtx-remote `SR18.channel` / `set_channel`: one byte at SETUP_BASE + 0x14 + layer * 16; 0 is OMNI; reception
 * reads it from RAM, so it takes effect at once. The page never calls the save-setup routine: what it writes is in the
 * unit's RAM until the unit saves its setup.
 *
 * Each change is a data poke, and the driver allows at most RUN (6) of those before the unit runs a step of the page's (a
 * call). The page keeps one of them free, so a later backup or write can still start: at most RUN - 1 changes in a row.
 * The unit counts on past this page's life, so the count is kept in the browser by the port's name (the same key as the
 * page before version 2 had), until the owner says that the unit was switched off.
 */
import { keep, kept } from "jtx-panel-kit/core/store";
import { CHANNEL_MAX, LAYERS, type Layer } from "../core/monitor";
import { RUN } from "../write/stub";
import type { Unit } from "../unit";

/** The layers as the unit's screen names them. */
export const LAYER_NAMES: Record<Layer, string> = { drums: "DRUMS", perc: "PERC", bass: "BASS" };
const ORDER = Object.keys(LAYERS) as Layer[];
export type Channels = Record<Layer, number>;
/** Changes in a row the page makes before one of its own steps has run on the unit (one poke kept free). */
export const CHANGES_IN_A_ROW = RUN - 1;
export const channelWords = (ch: number): string => (ch === 0 ? "OMNI" : ch >= 1 && ch <= CHANNEL_MAX ? String(ch) : `${ch} (not a channel)`);

const STORE = "sr18-channel-changes";
let mem: Record<string, number> = {};
function counts(): Record<string, number> {
  try {
    const k = JSON.parse(kept(STORE) ?? "null") as unknown;
    return k && typeof k === "object" ? { ...mem, ...(k as Record<string, number>) } : mem;
  } catch {
    return mem;
  }
}
function put(a: Record<string, number>) {
  mem = a;
  keep(STORE, JSON.stringify(a));
}

/** Changes the page may still make to the unit on this port. */
export const changesLeft = (unit: Unit, port: string): number => Math.max(0, CHANGES_IN_A_ROW - Math.max(unit.driver.pokesSinceCall, counts()[port] ?? 0));
/** The owner says that the unit was switched off and on (null: every unit). */
export function unitWasOff(port: string | null): void {
  const a = port === null ? {} : { ...counts() };
  if (port !== null) delete a[port];
  put(a);
}

export const readChannels = (unit: Unit): Promise<Channels> =>
  unit.run(async (d) => {
    const out = {} as Channels;
    for (const l of ORDER) out[l] = await d.channel(l);
    return out;
  });

/** Sets one, and says what the unit reports then. Rejects when no change is left, or it didn't answer. */
export async function setChannel(unit: Unit, port: string, layer: Layer, ch: number): Promise<number> {
  return unit.run(async (d) => {
    if (changesLeft(unit, port) <= 0) throw new Error("No more changes until the unit was switched off and on.");
    // counted before the poke: one whose reply is lost still landed, perhaps
    put({ ...counts(), [port]: Math.max(d.pokesSinceCall, counts()[port] ?? 0) + 1 });
    await d.setChannel(layer, ch);
    return d.channel(layer);
  }, { control: true });
}
