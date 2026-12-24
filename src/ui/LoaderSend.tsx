/**
 * The part steps 2 and Recovery share: put the unit in Download Ready, then stream a file to the boot loader,
 * paced to the MIDI line, with progress, time left and cancel. The view's UnitLock is taken before the first
 * message and left held (the view releases it when its flow ends); the screen is kept awake and closing the tab
 * asks first while the stream runs.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { checkSectorDownload, streamDownload, streamUpdate } from "../loader/download";
import { refuseToSend } from "../loader/firmware";
import type { Connection } from "./connection";
import { timedOutput } from "./connection";
import { KeepAwake, UnitLock, warnOnLeave } from "./guards";
import { lagMeter } from "../core/port";
import { duration } from "./BackupView";
import { IfUntested, Untested } from "./Untested";

export type SendOutcome = { ok: true } | { ok: false; sent: number; total: number; message: string };

/** The unit's screen, for a Demo unit: what the real one would show. */
export function DemoScreen({ conn }: { conn: Connection }) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  if (!conn.sim) return null;
  return (
    <p class="demo-screen">
      Demo unit's screen: <span class="mono">{conn.sim.screen()}</span>
    </p>
  );
}

export function LoaderSend(props: {
  conn: Connection;
  syx: Uint8Array;
  /** "update": a firmware update; "recovery": a sector (4 s wait after the first block, which erases it). */
  kind: "update" | "recovery";
  /** What is sent, for the button and messages ("V2.07", "stock 1.02", "sector 0x480000"). */
  what: string;
  /** The wait after each message, seconds (for the time left). */
  waits: number[];
  lock: UnitLock;
  /** The Demo unit runs this many times faster than the line. */
  demoSpeed: number;
  onRunning?: (on: boolean) => void;
  onDone: (o: SendOutcome) => void;
}) {
  const { conn, syx, waits } = props;
  const demo = conn.kind === "demo";
  const speed = demo ? props.demoSpeed : 1;
  const [phase, setPhase] = useState<"ready" | "sending" | "stopping">("ready");
  const [sent, setSent] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  /**
   * The owner's word that the unit's screen says Download Ready: the page can't see the screen, so the send waits for
   * it, and a stopped send asks for it again (the unit has to be put in Download Ready again).
   */
  const [saysReady, setSaysReady] = useState(false);
  /** Seconds the tab spent hidden while sending (the timer worker keeps the pacing there in Chrome; `lagMs` says). */
  const [hiddenS, setHiddenS] = useState(0);
  /** How far the stream fell behind its plan (ms), as measured on the messages handed over. */
  const [lagMs, setLagMs] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const total = waits.length;
  const totalS = waits.reduce((a, b) => a + b, 0) / speed;

  useEffect(() => () => abort.current?.abort(), []);

  async function send() {
    setNote(null);
    // The last gate, whatever the view did before: an update must be exactly Alesis' stock 1.02 or V2.07 (the
    // Demo unit also takes its own made-up files), a recovery one whole sound-ROM sector.
    try {
      if (props.kind === "update") {
        const why = await refuseToSend(syx, conn.kind === "demo" && conn.sim !== undefined);
        if (why) return setNote(why);
      } else checkSectorDownload(syx);
    } catch (e) {
      return setNote(`Refused: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!(await props.lock.take())) {
      setNote("Another tab of this page is driving the unit. Close it, or finish there.");
      return;
    }
    if (conn.signal.aborted) return setNote("The MIDI port was unplugged: plug it back in first.");
    const ctl = new AbortController();
    abort.current = ctl;
    // The connection ending (its port unplugged) stops the stream too.
    const onEnd = () => ctl.abort(conn.signal.reason);
    conn.signal.addEventListener("abort", onEnd, { once: true });
    const awake = new KeepAwake();
    let done = 0;
    let lastPaint = 0;
    setPhase("sending");
    setSent(0);
    setHiddenS(0);
    setLagMs(0);
    const title = document.title;
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = performance.now();
        document.title = `⚠ Sending ${props.what}: bring this tab back`;
      } else {
        if (hiddenAt !== null) {
          const s = (performance.now() - hiddenAt) / 1000;
          setHiddenS((h) => h + s);
        }
        hiddenAt = null;
        document.title = title;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    props.onRunning?.(true);
    warnOnLeave(true);
    await awake.start();
    try {
      const meter = lagMeter(timedOutput(conn), waits, speed);
      const opts = {
        signal: ctl.signal,
        speed,
        onProgress: (k: number) => {
          done = k;
          const now = performance.now();
          if (now - lastPaint > 100 || k === total) {
            lastPaint = now;
            setSent(k);
            setLagMs(meter.lagMs());
          }
        },
      };
      const out = meter.output;
      if (props.kind === "update") await streamUpdate(out, syx, opts);
      else await streamDownload(out, syx, opts);
      props.onDone({ ok: true });
    } catch (e) {
      const why = conn.signal.aborted
        ? "Stopped: the MIDI port was unplugged"
        : ctl.signal.aborted
          ? "Cancelled"
          : `Stopped: ${e instanceof Error ? e.message : String(e)}`;
      setSaysReady(false);
      props.onDone({ ok: false, sent: done, total, message: why });
    } finally {
      conn.signal.removeEventListener("abort", onEnd);
      document.removeEventListener("visibilitychange", onVisibility);
      document.title = title;
      awake.stop();
      warnOnLeave(false);
      props.onRunning?.(false);
      abort.current = null;
      setPhase("ready");
    }
  }

  if (phase === "sending" || phase === "stopping") {
    const left = waits.slice(sent).reduce((a, b) => a + b, 0) / speed;
    const pct = total ? (100 * sent) / total : 0;
    return (
      <div>
        <div class="row">
          <progress max={total} value={sent} aria-label="messages sent" />
          <span class="stats">
            {sent.toLocaleString("en")} / {total.toLocaleString("en")} {props.kind === "update" ? "messages" : "blocks"} ·{" "}
            {duration(left)} left ({pct.toFixed(0)}%)
          </span>
        </div>
        <p>
          <b>Do not touch the unit or the cable, and keep this tab in front.</b> The unit's counter climbs as it
          writes.
        </p>
        {hiddenS > 0 && (
          <p class="warn">
            ! This tab was in the background for {Math.round(hiddenS)} s.{" "}
            {lagMs < 100 ? (
              <>
                The messages kept their timing all the same (the pacing runs on a background timer). A tab in the
                background can still be stopped (the computer going to sleep, the browser suspending the tab to save
                memory): keep the tab in front until it is done.
              </>
            ) : (
              <>
                The browser slowed this tab, so the gaps between messages grew by {(lagMs / 1000).toFixed(1)} s in all
                (messages are never bunched).{" "}
                <IfUntested claim="loader.long-gaps">
                  Whether the boot loader minds long gaps is <Untested claim="loader.long-gaps" />.{" "}
                </IfUntested>
                Keep the tab in front until it is done.
              </>
            )}
          </p>
        )}
        {demo && <DemoScreen conn={conn} />}
        <div class="row">
          <button
            disabled={phase === "stopping"}
            onClick={() => {
              setPhase("stopping");
              abort.current?.abort();
            }}
          >
            {phase === "stopping" ? "Stopping…" : "Cancel"}
          </button>
          <span class="muted small">
            Cancel takes about a second. A stopped send can always be done again: power-cycle the unit, enter Download
            Ready (hold REC) and send again.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div>
      <ol class="plain">
        <li>Switch the SR-18 off.</li>
        <li>Hold REC and switch it on. Keep holding REC until the screen says "Download Ready".</li>
        <li>
          Then tick this, and send. The page can't see the unit's screen, and in Download Ready the SR-18 answers
          nothing the page knows of, so the page can't check: it takes your word for it.
          <br />
          <label class="check">
            <input
              type="checkbox"
              checked={saysReady}
              aria-label="The SR-18's screen says Download Ready"
              onChange={(e) => setSaysReady((e.target as HTMLInputElement).checked)}
            />
            The SR-18's screen says Download Ready
          </label>
        </li>
      </ol>
      {demo && (
        <div class="row">
          <button onClick={() => conn.sim?.powerCycle("REC")}>Demo: switch off, hold REC, switch on</button>
          <DemoScreen conn={conn} />
        </div>
      )}
      <div class="row">
        <button class={saysReady ? "primary" : ""} disabled={!saysReady} onClick={send}>
          It says Download Ready: send {props.what}
        </button>
        <span class="muted">
          {total.toLocaleString("en")} {props.kind === "update" ? "messages" : "blocks"}, about {duration(totalS)}
          {demo && props.demoSpeed !== 1 ? ` (the Demo unit runs ${props.demoSpeed} times faster than a real one)` : ""}
        </span>
      </div>
      {props.kind === "recovery" && (
        <IfUntested claim="recovery.browser">
          <p class="muted small">
            A recovery from the browser is <Untested claim="recovery.browser" /> on a unit.
          </p>
        </IfUntested>
      )}
      {note && <p class="bad">{note}</p>}
    </div>
  );
}
