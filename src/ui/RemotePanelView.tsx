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
 * - The keys are drawn where they sit on the unit (PanelFace.tsx), with their printed labels. They are offered only
 *   once a screen read has answered on this connection: a unit that can't answer (stock firmware) can't take keys.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { later } from "../core/timer";
import { KEYS, TESTED_KEYS } from "../write/stub";
import { PanelFace, type KeyState } from "./PanelFace";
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
  /** A real unit that hasn't answered as V2.07 on this connection yet: nothing is read until it has. */
  const [waiting, setWaiting] = useState(false);
  const [isHidden, setHidden] = useState(hidden());
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  /** A screen read has answered on this connection: keys are offered from then on. */
  const [reached, setReached] = useState(false);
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
    setReached(false);
  }, [conn]);

  const polling = !!conn && live && !busy && !isHidden;

  useEffect(() => {
    if (!polling || !conn) return;
    let stopped = false;
    let cancel: (() => void) | null = null;
    const tick = async () => {
      if (stopped) return;
      const t0 = performance.now();
      // Until the unit has answered a ping as V2.07, the page sends it nothing but pings (Check unit sends them).
      const unanswered = conn.unit.requireAnswer && !conn.unit.answered;
      setWaiting(unanswered);
      if (!sendingRef.current && !unanswered) {
        try {
          const r = await withUnitLock(() => readPanel(conn.unit), 0);
          if (stopped) return;
          if (r === "busy") setHeld(true);
          else {
            setHeld(false);
            setRead(r);
            setError(null);
            setReached(true);
          }
        } catch (e) {
          if (stopped) return;
          setLive(false);
          setReached(false);
          setError(e instanceof Error ? e.message : String(e));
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

  async function press(key: { code: number }, label: string) {
    if (!conn || sendingRef.current) return;
    setNote(null);
    if (busy) {
      setNote(`Not sent: another step of this page is using the unit. ${label} can be pressed when it is done.`);
      return;
    }
    sendingRef.current = true;
    setSending(label);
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
      addLog({ label, at });
      if (key.code === KEYS.PLAY || key.code === KEYS.STOP) {
        const want = key.code === KEYS.PLAY;
        await wait(FOLLOW_MS);
        const run = await withUnitLock(() => readPanel(conn.unit));
        if (run !== "busy") {
          setRead(run);
          const untested = TESTED_KEYS.has(key.code) ? "" : " (an untested key: it may not be PLAY on a unit)";
          if (run.running === want) annotate(at, want ? "the unit is playing" : "the unit stopped", false);
          else annotate(at, want ? `the unit is not playing${untested}` : `the unit is still playing${untested}`, true);
        }
      }
    } catch (e) {
      setNote(`${label} was not sent: ${e instanceof Error ? e.message : String(e)}`);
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
  const notYet = !reached ? (error ? "the unit can't take keys from this page (see above)" : "waiting for the first screen read") : null;
  const keyState = (k: { code: number }): KeyState => ({
    untested: !TESTED_KEYS.has(k.code),
    disabled: busy ? "another step of this page is using the unit" : sending ? "sending the last key" : (notYet ?? undefined),
  });
  const heading = reached && !error ? "connected · screen live" : props.status;
  return (
    <section class="card remote">
      <div class="row remote-head">
        <h2>Remote panel</h2>
        <span class="muted">{heading}</span>
        <span class="run">
          <span class={`dot ${read ? (read.running ? "ok" : "none") : "none"}`} aria-hidden="true" />{" "}
          {read ? (read.running ? "playing" : "stopped") : "not read yet"}
        </span>
        <label>
          <input type="checkbox" checked={live} onChange={(e) => setLive((e.target as HTMLInputElement).checked)} /> Live
        </label>
      </div>
      <p class="muted small">
        The unit's own screen and keys, from here. Screen: {state}.
        {conn.kind === "demo" && " The Demo unit's screen only changes on PLAY and STOP: other keys are sent and listed under Last keys, but its screen stays as it is."}
      </p>
      {error && (
        <div class="note bad">
          <p class="plain-text">
            <b>This unit didn't answer the panel's screen read.</b> The Remote panel needs the V2.07 firmware: a unit on
            stock 1.02 answers nothing over MIDI. Update it in step 2 (or, if it already runs V2.07, check the cables in
            step 1), then turn Live on again.
          </p>
          <details class="more">
            <summary>What the page saw</summary>
            <span class="mono small">{error}</span>
          </details>
        </div>
      )}
      {waiting && !busy && (
        <p class="warn">
          The screen is read once the unit has answered as V2.07 on this connection: press Check unit at the top.
          Until then the page sends it nothing but that check.
        </p>
      )}
      {busy && <p class="warn">The unit is busy with another step of this page: the screen is not read and keys are not sent until it is done.</p>}
      {!busy && held && <p class="warn">Another step or another tab of this page holds the unit: the screen is not read until it lets go.</p>}

      <PanelFace
        screen={
          <pre class={`lcd${live && !busy && !held ? "" : " stale"}`} aria-label="The unit's screen" aria-live="off">
            {screen}
          </pre>
        }
        keyState={keyState}
        onPress={(k, name) => void press(k, name)}
        dialNote="can't be turned from here: INC and DEC do its job"
      />
      <p class="muted small panel-legend">
        <span>
          <span class="legend-key" aria-hidden="true" /> dashed edge and dot: <span class="tag">untested</span> on a unit
          so far
        </span>
        <span>RECORD SETUP is drawn but never sent.</span>
        {notYet && <span>Keys wait for the first screen read.</span>}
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
        release (no holding), a pad plays at one fixed level, and the dial can't be turned from here: INC and DEC do
        its job.
      </p>
      <details class="more">
        <summary>Details</summary>
        <ul class="small">
          <li>
            The screen is the unit's 24-character screen buffer as it is, other bytes shown as spaces. How the unit lays
            out the characters past the 16th is <span class="tag">untested</span>.
          </li>
          <li>
            RECORD SETUP froze the unit twice, so it is never sent. COUNT and START are the footswitch inputs, not
            panel keys, so they are not drawn.
          </li>
          <li>
            Every key's code comes from the firmware's own key table. STOP, PATTERN/SONG, DRUM SET, EFFECTS, ERASE,
            SAVE/COPY, SYSTEM SETUP and REC have been tried on a unit; the rest are <span class="tag">untested</span>.
            Which PAGE key is up and which is down is inferred from the manual.
          </li>
          <li>The REC and TEMPO lights are drawn but not read from the unit.</li>
        </ul>
      </details>
    </section>
  );
}
