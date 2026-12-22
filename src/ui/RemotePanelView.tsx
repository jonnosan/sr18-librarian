/**
 * Remote panel: the unit's screen and run flag, read about three times a second, and its panel keys, pressed from
 * here (jtx-remote's `Panel`: src/write/panel.ts). Needs V2.07.
 *
 * - Each read is one 24-byte peek (the screen) and one 1-byte peek (the run flag), under the unit's Web Lock taken
 *   only if free: while another step of the page (a backup, a write, a flash, a live Library read) or another tab
 *   holds the unit, the reads pause and the page says so, and keys are refused.
 * - The reads are timed on the timer worker (src/core/timer.ts) but stop while the tab is hidden: nobody is
 *   looking at the screen then, and the MIDI line is left free. They start again when the tab is shown.
 * - A key press loads the writer into the unit's RAM once per connection (checked with one 16-byte peek before
 *   each later press, so a unit switched off and on gets it again), then sends key-down and key-up.
 * - PLAY (code 20) is untested: after PLAY or STOP the page reads the run flag and says whether the unit followed.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { later } from "../core/timer";
import { KEYS, TESTED_KEYS } from "../write/stub";
import { Panel, SCREEN_BYTES, readPanel } from "../write/panel";
import type { Connection } from "./connection";
import { withUnitLock } from "./guards";

/** Milliseconds from the start of one read to the start of the next (about 3 a second). */
export const POLL_MS = 333;
/** The least gap between two reads, however slow the last one was: the line is never kept busy by the panel alone. */
export const POLL_GAP_MS = 150;
/** How long after PLAY or STOP the page reads the run flag to see whether the unit followed. */
export const FOLLOW_MS = 400;
const LOG_MAX = 8;

const panels = new WeakMap<Connection, Panel>();

/** One Panel per connection, so the writer is loaded once (jtx-remote's Panel loads it when made). */
export function panelFor(conn: Connection): Panel {
  let p = panels.get(conn);
  if (!p) {
    p = new Panel(conn.unit);
    panels.set(conn, p);
  }
  return p;
}

interface Key {
  label: string;
  code: number;
  title?: string;
}

const k = (label: string, name: string, title?: string): Key => ({ label, code: KEYS[name] as number, title });

/** The keys as the mockup groups them. RECORD SETUP is not offered; COUNT is a footswitch input, not a key. */
export const GROUPS: { name: string; keys: Key[] }[] = [
  {
    name: "Mode",
    keys: [k("PRESET", "PRESET"), k("PAT/SONG", "SONG"), k("DRUM SET", "DRUMSET"), k("EFFECTS", "EFFECTS"), k("SYSTEM SETUP", "SYSSET"), k("STEP EDIT", "STEPEDIT")],
  },
  {
    name: "Transport",
    keys: [k("■ STOP", "STOP"), k("▶ PLAY", "PLAY"), k("● REC", "REC"), k("TAP TEMPO", "TAP"), k("A", "A"), k("B", "B"), k("FILL", "FILL")],
  },
  {
    name: "Edit",
    keys: [k("ERASE", "ERASE"), k("SAVE/COPY", "SAVE"), k("<PAGE", "PAGE_LEFT"), k("PAGE>", "PAGE_RIGHT"), k("DEC −", "DEC"), k("INC +", "INC")],
  },
  { name: "Numbers", keys: [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => k(String(n), `NUM${n}`)) },
  {
    name: "Pads",
    keys: [
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => k(String(n), `PAD${n}`, `pad ${n}`)),
      k("DRUM", "DRUM", "pad bank"),
      k("PERC", "PERC", "pad bank"),
      k("BASS", "BASS", "pad bank"),
      k("ROLL", "ROLL"),
      k("MUTE", "MUTE"),
      k("PAT PLAY", "PATPLAY"),
    ],
  },
];

interface LogLine {
  label: string;
  at: Date;
  note?: string;
  bad?: boolean;
}

type Read = { screen: string; running: boolean };

function hhmmss(d: Date): string {
  return d.toTimeString().slice(0, 8);
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => later(r, ms));
}

export function RemotePanelView(props: {
  conn: Connection | null;
  /** A step of this page is using the unit (a backup, a flash, a write, a restore). */
  busy: boolean;
  /** What the header says of the unit (e.g. "V2.07 monitor (1,77) · Alesis SR-18"). */
  status: string;
}) {
  const { conn, busy } = props;
  const [live, setLive] = useState(true);
  const [read, setRead] = useState<Read | null>(null);
  const [held, setHeld] = useState(false); // the last read found the unit's lock held elsewhere
  const [isHidden, setHidden] = useState(hidden());
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const sendingRef = useRef(false);

  useEffect(() => {
    const on = () => setHidden(hidden());
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  // A new unit: start over.
  useEffect(() => {
    setRead(null);
    setError(null);
    setNote(null);
    setHeld(false);
    setLog([]);
    setLive(true);
  }, [conn]);

  const polling = !!conn && live && !busy && !isHidden;

  useEffect(() => {
    if (!polling || !conn) return;
    let stopped = false;
    let cancel: (() => void) | null = null;
    const tick = async () => {
      if (stopped) return;
      const t0 = performance.now();
      if (!sendingRef.current) {
        try {
          const r = await withUnitLock(() => readPanel(conn.unit), 0);
          if (stopped) return;
          if (r === "busy") setHeld(true);
          else {
            setHeld(false);
            setRead(r);
            setError(null);
          }
        } catch (e) {
          if (stopped) return;
          setLive(false);
          setError(
            `The unit did not answer the screen read (${e instanceof Error ? e.message : String(e)}). The Remote panel needs ` +
              `V2.07: check the unit in step 1, then turn Live on again.`,
          );
          return;
        }
      }
      if (!stopped) cancel = later(() => void tick(), Math.max(POLL_GAP_MS, POLL_MS - (performance.now() - t0)));
    };
    void tick();
    return () => {
      stopped = true;
      cancel?.();
    };
  }, [polling, conn]);

  function addLog(line: LogLine) {
    setLog((l) => [line, ...l].slice(0, LOG_MAX));
  }

  function annotate(at: Date, note: string, bad: boolean) {
    setLog((l) => l.map((x) => (x.at === at ? { ...x, note, bad } : x)));
  }

  async function press(key: Key) {
    if (!conn || sendingRef.current) return;
    setNote(null);
    if (busy) {
      setNote(`Not sent: another step of this page is using the unit. ${key.label} can be pressed when it is done.`);
      return;
    }
    sendingRef.current = true;
    setSending(key.label);
    const at = new Date();
    try {
      const p = panelFor(conn);
      const r = await withUnitLock(async () => {
        await p.ensure(p.loaded); // the writer once per connection; later, one peek to see it is still there
        await p.press(key.code);
      });
      if (r === "busy") {
        setNote(`Not sent: the unit is busy with another step or another tab of this page (a backup, a write or a flash).`);
        return;
      }
      addLog({ label: key.label, at });
      if (key.code === KEYS.PLAY || key.code === KEYS.STOP) {
        const want = key.code === KEYS.PLAY;
        await wait(FOLLOW_MS);
        const run = await withUnitLock(() => readPanel(conn.unit));
        if (run !== "busy") {
          setRead(run);
          const untested = TESTED_KEYS.has(key.code) ? "" : ` (code ${key.code}, untested)`;
          if (run.running === want) annotate(at, want ? "the unit is playing" : "the unit stopped", false);
          else annotate(at, want ? `the unit is not playing${untested}` : `the unit is still playing${untested}`, true);
        }
      }
    } catch (e) {
      setNote(`${key.label} was not sent: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      sendingRef.current = false;
      setSending(null);
    }
  }

  if (!conn) {
    return (
      <section class="card">
        <h2>Remote panel</h2>
        <p class="muted">Choose a unit at the top (or a Demo unit) first.</p>
      </section>
    );
  }

  const state = busy
    ? "paused: another step of this page is using the unit"
    : held
      ? "paused: another step or tab holds the unit"
      : !live
        ? "Live is off"
        : isHidden
          ? "paused while this tab is hidden"
          : "read from the unit 3× a second";
  const screen = read?.screen ?? " ".repeat(SCREEN_BYTES);
  return (
    <section class="card remote">
      <div class="row remote-head">
        <h2>Remote panel</h2>
        <span class="muted">{props.status}</span>
        <span class="run">
          <span class={`dot ${read ? (read.running ? "ok" : "none") : "none"}`} aria-hidden="true" />{" "}
          {read ? (read.running ? "playing" : "stopped") : "not read yet"}
        </span>
        <label>
          <input type="checkbox" checked={live} onChange={(e) => setLive((e.target as HTMLInputElement).checked)} /> Live
        </label>
      </div>
      <pre class={`lcd${live && !busy && !held ? "" : " stale"}`} aria-label="The unit's screen" aria-live="off">
        {screen}
      </pre>
      <p class="muted small">
        Screen: {state}. It is the 24-byte screen buffer as it is, other bytes shown as spaces; how the unit lays out the
        characters past the 16th is <span class="tag">untested</span>.
      </p>
      {error && <p class="bad">{error}</p>}
      {busy && <p class="warn">The unit is busy with another step of this page: the screen is not read and keys are not sent until it is done.</p>}
      {!busy && held && <p class="warn">Another step or another tab of this page holds the unit: the screen is not read until it lets go.</p>}

      <div class="keys">
        {GROUPS.map((g) => (
          <div class="keyrow" key={g.name}>
            <span class="keygroup muted">{g.name}</span>
            <span class="keybtns">
              {g.keys.map((key) => (
                <button
                  key={key.code}
                  class={`key${TESTED_KEYS.has(key.code) ? "" : " untested"}`}
                  disabled={busy || !!sending}
                  title={`${key.title ?? key.label}: code ${key.code}${TESTED_KEYS.has(key.code) ? "" : ", untested"}`}
                  onClick={() => void press(key)}
                >
                  {key.label}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
      <p class="muted small">
        RECORD SETUP is not offered: it froze the unit twice. COUNT is not offered either: in the firmware's key table it
        and START are the footswitch inputs, not panel keys. Keys with a dashed edge are <span class="tag">untested</span>{" "}
        (their codes come from the firmware's own key table); STOP, PAT/SONG, DRUM SET, EFFECTS, ERASE, SAVE/COPY,
        SYSTEM SETUP and REC have been tried on a unit.
      </p>
      {sending && <p class="busy">Sending {sending}…</p>}
      {note && <p class="bad">{note}</p>}

      <p>
        <b>Last keys:</b>{" "}
        {log.length === 0 ? (
          <span class="muted">none yet</span>
        ) : (
          log.map((l, i) => (
            <span key={`${l.at.getTime()}-${i}`} class="logkey">
              {i > 0 && " · "}
              {l.label} ({hhmmss(l.at)}){l.note && <span class={l.bad ? "bad" : "muted"}> {l.note}</span>}
            </span>
          ))
        )}
      </p>
      <p class="note">
        Keys change the unit exactly as its own panel does, including erasing and saving. A key is a quick press and
        release (no holding), a pad plays at one fixed level, and the data wheel can't be turned from here: DEC and INC
        do its job.
      </p>
    </section>
  );
}
