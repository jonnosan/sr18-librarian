/**
 * Each layer's MIDI channel (W5), on the Panel under SYSTEM SETUP's own words (page 1, MIDI CH): DRUMS, PERC and BASS,
 * OMNI or 1-16. Read from the unit when the Panel has reached it; changed on the unit only when the owner picks a
 * value, then read back and shown as the unit reports it.
 *
 * Mirrors jtx-remote `SR18.channel` / `set_channel` (jtxremote/devices/sr18.py): the layers drums, perc and bass; one
 * byte at SETUP_BASE + 0x14 + layer * 16 (src/core/monitor.ts `channelAddr`, inside the driver's allow-list); 0 is
 * OMNI, 1-16 a channel; reception reads it from RAM, so it takes effect at once. The page never calls the save-setup
 * routine (`persist` is never used here): what it writes is in the unit's RAM until the unit saves its setup.
 *
 * Each change is a data poke, and the driver allows at most RUN (6) of those before the unit runs a step of the
 * page's (a call). The page keeps one of them free, so a later backup or write can still start: at most RUN - 1
 * changes in a row.
 */
import { isTested } from "../tested";
import { useEffect, useRef, useState } from "preact/hooks";
import { CHANNEL_MAX, LAYERS, type Layer } from "../core/monitor";
import { RUN } from "../write/stub";
import type { Connection } from "./connection";
import { withUnitLock } from "./guards";
import { Untested } from "./Untested";

/** The layers as the unit's screen names them. */
export const LAYER_NAMES: Record<Layer, string> = { drums: "DRUMS", perc: "PERC", bass: "BASS" };
const ORDER = Object.keys(LAYERS) as Layer[];

/** Changes in a row the page makes before one of its own steps has run on the unit (one poke kept free). */
export const CHANGES_IN_A_ROW = RUN - 1;

export function channelWords(ch: number): string {
  return ch === 0 ? "OMNI" : ch >= 1 && ch <= CHANNEL_MAX ? String(ch) : `${ch} (not a channel)`;
}

type Values = Partial<Record<Layer, number>>;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Channel changes made to each unit (by its port's name) in this page's life. The unit counts pokes since its last
 * call, and a new connection (Change unit) starts the page's own count again, so this one is kept outside it and
 * only a power-cycle of the unit is taken to clear it (the page doesn't credit calls a later job may make).
 */
const STORE = "sr18-channel-changes";
const madeTo = {
  all(): Record<string, number> {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, number>;
    } catch {
      return mem;
    }
  },
  get(k: string): number | undefined {
    return this.all()[k];
  },
  set(k: string, n: number): void {
    const a = { ...this.all(), [k]: n };
    mem = a;
    try {
      localStorage.setItem(STORE, JSON.stringify(a));
    } catch {
      /* kept in memory only */
    }
  },
  clear(k?: string): void {
    const a = k ? { ...this.all() } : {};
    if (k) delete a[k];
    mem = a;
    try {
      localStorage.setItem(STORE, JSON.stringify(a));
    } catch {
      /* kept in memory only */
    }
  },
};
let mem: Record<string, number> = {};
/** For tests: forget the counts (a new browser). */
export function forgetChannelChanges(): void {
  madeTo.clear();
}

export function LayerChannels(props: {
  conn: Connection | null;
  /** A step of this page is using the unit. */
  busy: boolean;
  /** The unit has answered the Panel's reads on this connection (V2.07). */
  ready: boolean;
}) {
  const { conn, busy, ready } = props;
  const unit = conn?.unit ?? null;
  const [values, setValues] = useState<Values>({});
  const [working, setWorking] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const [, redraw] = useState(0);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  async function readAll(): Promise<void> {
    if (!unit) return;
    setWorking("reading");
    try {
      const got = await withUnitLock(async () => {
        const out: Values = {};
        for (const l of ORDER) out[l] = await unit.channel(l);
        return out;
      });
      if (!live.current) return;
      if (got === "busy") setNote({ text: "Not read: another step or tab of this page holds the unit. Read again once it is done.", bad: true });
      else {
        setValues(got);
        setNote(null);
      }
    } catch (e) {
      if (live.current) setNote({ text: `The channels couldn't be read: ${errText(e)}`, bad: true });
    } finally {
      if (live.current) setWorking(null);
    }
  }

  // Read when the Panel has reached the unit (again after a job), never while a job runs. Nothing is written here.
  useEffect(() => {
    setValues({});
    setNote(null);
    if (unit && ready && !busy) void readAll();
  }, [unit, ready, busy]);

  const key = conn ? (conn.label ?? conn.port.label ?? "unit") : "";
  const made = Math.max(unit?.pokesSinceCall ?? 0, madeTo.get(key) ?? 0);
  const left = unit ? Math.max(0, CHANGES_IN_A_ROW - made) : 0;

  async function pick(layer: Layer, ch: number): Promise<void> {
    // only a pick on a value the unit has reported, with the unit free: a disabled select can still fire
    if (!unit || working || busy || !ready || values[layer] === undefined) return;
    if (left <= 0) {
      setNote({ text: noMore, bad: true });
      redraw((n) => n + 1);
      return;
    }
    setWorking(layer);
    setNote(null);
    try {
      const got = await withUnitLock(async () => {
        // read again inside the lock (another tab may have counted meanwhile); counted before the poke: one whose
        // reply is lost still landed, perhaps
        madeTo.set(key, Math.max(unit.pokesSinceCall, madeTo.get(key) ?? 0) + 1);
        await unit.setChannel(layer, ch);
        return unit.channel(layer); // read back: what the unit holds now
      });
      if (!live.current) return;
      if (got === "busy") {
        setNote({ text: "Not changed: another step or tab of this page holds the unit.", bad: true });
        return;
      }
      setValues((v) => ({ ...v, [layer]: got }));
      setNote(
        got === ch
          ? { text: `The unit reports ${LAYER_NAMES[layer]} on ${channelWords(got)}.`, bad: false }
          : { text: `Asked for ${channelWords(ch)}; the unit reports ${LAYER_NAMES[layer]} on ${channelWords(got)}.`, bad: true },
      );
    } catch (e) {
      if (!live.current) return;
      setNote({ text: `${LAYER_NAMES[layer]} not changed: ${errText(e)}`, bad: true });
      // what the unit holds now, if it answers (the poke's reply may have been lost after it landed)
      try {
        const now = await withUnitLock(() => unit.channel(layer));
        if (now !== "busy" && live.current) setValues((v) => ({ ...v, [layer]: now }));
      } catch {
        if (live.current) setValues((v) => ({ ...v, [layer]: undefined }));
      }
    } finally {
      if (live.current) setWorking(null);
    }
  }

  if (!conn || !unit) return null;
  const why = busy ? "another step of this page is using the unit" : !ready ? "waiting for the first screen read" : null;
  return (
    <div class="lc" role="group" aria-labelledby="lc-title">
      <div class="lc-row">
        <span class="lc-title" id="lc-title">
          <b>SYSTEM SETUP · MIDI CH</b> <Untested claim="setup.layer-channel" />
        </span>
        {ORDER.map((l) => {
          const v = values[l];
          const known = v !== undefined;
          const odd = known && !(v >= 0 && v <= CHANNEL_MAX);
          return (
            <label class="lc-layer" key={l}>
              {LAYER_NAMES[l]}{" "}
              <select
                aria-label={`${LAYER_NAMES[l]} MIDI channel`}
                value={known ? String(v) : ""}
                disabled={!!why || !known || !!working || left <= 0}
                onChange={(e) => {
                  const sel = e.target as HTMLSelectElement;
                  const ch = Number(sel.value);
                  sel.value = known ? String(v) : ""; // shows the unit's value until the unit reports the new one
                  void pick(l, ch);
                }}
              >
                {!known && <option value="">{working === "reading" ? "…" : "?"}</option>}
                {odd && <option value={String(v)}>{channelWords(v)}</option>}
                {Array.from({ length: CHANNEL_MAX + 1 }, (_, ch) => (
                  <option value={String(ch)} key={ch}>
                    {channelWords(ch)}
                  </option>
                ))}
              </select>
              {working === l && <span class="lc-busy muted small"> setting…</span>}
            </label>
          );
        })}
        <button type="button" class="link" disabled={!!why || !!working} onClick={() => void readAll()}>
          Read again
        </button>
      </div>
      <p class="lc-help muted small">
        The channel each layer plays from. A pick changes it on the unit at once, in its working memory, and the page
        reads it back; the page never saves the setup. {isTested("setup.layer-channel-power-off") ? "Tried on a unit" : "From the firmware"}: until the
        setup is saved on the unit, it goes back to its saved channel when switched off. <Untested claim="setup.layer-channel-power-off" />
        {why && <> Not now: {why}.</>}
        {!why && left > 0 && left < CHANGES_IN_A_ROW && (
          <> {left} more change{left === 1 ? "" : "s"} before the page needs a step of its own on the unit.</>
        )}
      </p>
      {!why && left <= 0 && (
        <p class="lc-note bad small">
          {noMore}{" "}
          <button
            onClick={() => {
              madeTo.clear(key); // the page's own count only: the driver's guard stays until a new connection
              redraw((n) => n + 1);
            }}
          >
            I've switched it off and on
          </button>
        </p>
      )}
      {note && (
        <p class={`lc-note small ${note.bad ? "bad" : ""}`} role="status">
          {note.text}
        </p>
      )}
    </div>
  );
}

const noMore =
  `The page has made ${CHANGES_IN_A_ROW} changes in a row to the unit's memory, as many as it makes before one of its own ` +
  "steps runs on the unit. To change more, switch the unit off and on (that also puts back the channels saved in its " +
  "setup), press the button below, then connect again (Change unit).";
