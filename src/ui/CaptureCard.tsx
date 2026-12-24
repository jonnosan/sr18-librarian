/**
 * Capturing a user-memory backup: the page listens while the SR-18 sends SEND OUT MIDI from its own panel (System
 * Setup page 17). Backup & restore offers it on its own; the Drum Sets gate offers it before a Drum Set replaces the
 * user memory.
 */
import { UnitLock } from "./guards";
import { useEffect, useRef, useState } from "preact/hooks";
import { DumpCatcher, dumpSyx, type CapturedDump } from "../core/capture";
import { demoDump, type Connection } from "./connection";
import { download } from "./download";
import { Untested } from "./Untested";

export function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

/** The file name a captured dump is downloaded (and kept in this browser) under. */
export const captureName = (d: CapturedDump): string => `sr18-user-memory-${stamp(d.at)}.syx`;

/**
 * How many captures are listening now, on any tab. While one listens nothing else may read the unit (the panel's
 * polling would share the unit's MIDI OUT with the dump): App counts it as a job.
 */
let listeningNow = 0;
const watchers = new Set<() => void>();
export const capturing = {
  get on(): boolean {
    return listeningNow > 0;
  },
  watch(fn: () => void): () => void {
    watchers.add(fn);
    return () => watchers.delete(fn);
  },
};
function countListening(delta: 1 | -1) {
  listeningNow = Math.max(0, listeningNow + delta);
  for (const fn of watchers) fn();
}

export function CaptureCard({
  conn,
  onCaptured,
  compact,
  startLabel,
}: {
  conn: Connection;
  /** Told when a whole dump (or a part one) has come in. */
  onCaptured?: (d: CapturedDump) => void;
  /** Inside another card (the Drum Sets gate): no card of its own, no heading. */
  compact?: boolean;
  /** The start button's words, where another wording fits better (the Firmware tab's step 0). */
  startLabel?: string;
}) {
  const [listening, setListening] = useState(false);
  const [packets, setPackets] = useState<number | null>(null);
  const [dump, setDump] = useState<CapturedDump | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);
  // only a change of connection stops a capture (not the first run of this effect, which comes after the first
  // paint: a press before it would be stopped at once)
  const lastConn = useRef(conn);
  useEffect(() => {
    if (lastConn.current === conn) return;
    lastConn.current = conn;
    stopRef.current?.();
    stopRef.current = null;
    setListening(false);
    setPackets(null);
  }, [conn]);

  const lock = useRef(new UnitLock());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [refused, setRefused] = useState(false);
  useEffect(() => () => lock.current.release(), []);

  async function start() {
    // the unit's lock while listening: no backup, write, recovery or firmware send (here or in another tab) starts
    // meanwhile, and none already running is shared with the dump
    const startedOn = conn;
    if (!(await lock.current.take())) {
      if (alive.current) setRefused(true);
      return;
    }
    // the card went away, or the connection changed, while the lock was awaited: let it go, start nothing
    if (!alive.current || lastConn.current !== startedOn) {
      lock.current.release();
      return;
    }
    setRefused(false);
    try {
      begin();
    } catch (e) {
      lock.current.release();
      throw e;
    }
  }

  function begin() {
    const catcher = new DumpCatcher(
      (d) => {
        setDump(d);
        onCaptured?.(d);
        setListening(false);
        stopRef.current?.();
        stopRef.current = null;
      },
      (n) => setPackets(n),
    );
    const off = conn.port.listen((m) => catcher.feed(m));
    let done = false;
    countListening(1);
    stopRef.current = () => {
      if (done) return;
      done = true;
      off();
      countListening(-1);
      lock.current.release();
    };
    setPackets(null);
    setListening(true);
  }

  function stop() {
    stopRef.current?.();
    stopRef.current = null;
    setListening(false);
  }

  const Box = compact ? "div" : "section";
  return (
    <Box class={compact ? "capture" : "card"}>
      {!compact && (
        <>
          <h2>
            User-memory backup: your patterns, songs and Drum Sets <Untested claim="capture.send-out" />
          </h2>
          <p>
            The SR-18 can send all its user patterns, songs and Drum Sets out of its MIDI OUT. This page listens and
            keeps the dump as a .syx file, in this browser: download it to keep it elsewhere. Nothing is sent to the
            unit.
          </p>
        </>
      )}
      {!listening && (
        <button onClick={() => void start()} disabled={!conn}>
          {startLabel ?? "Save your patterns & songs"}
        </button>
      )}
      {!listening && refused && (
        <p class="bad small">Not now: another step of this page (or another tab) is using the unit. Start this once it is done.</p>
      )}
      {listening && (
        <div>
          <p class="busy">
            Listening. On the SR-18: press SYSTEM SETUP, page to 17 (SEND OUT MIDI?) and confirm it.
            {packets !== null && ` ${packets} packets so far.`}
          </p>
          <div class="row">
            <button onClick={stop}>Stop listening</button>
            {conn.sim && (
              <button onClick={() => conn.sim?.sendOutMidi(demoDump())}>Demo: send a dump from the demo unit</button>
            )}
          </div>
        </div>
      )}
      {dump && (
        <div>
          <p class={dump.complete ? "ok" : "warn"}>
            {dump.complete ? "✓" : "!"} Captured {dump.at.toLocaleString()}: {dump.packets} packets
            {dump.complete
              ? ", count matches the end message."
              : `; the end message says ${dump.endCount}${dump.badPackets ? `, ${dump.badPackets} with a bad checksum` : ""}. Capture it again.`}
          </p>
          {dump.versions.length > 0 && (
            <p>
              Its header names {dump.versions.join(", ")}: the firmware's version, then the sound ROM's (SOUNDROM, as
              SYSTEM SETUP shows it at power-on). <Untested claim="capture.header-version" />
              {conn.sim && (
                <>
                  {" "}
                  The Demo unit's dump is made up: its header always names V1.02, whatever the Demo unit runs. A real
                  SR-18 on V2.07 names V2.07 there.
                </>
              )}
            </p>
          )}
          <button onClick={() => download(captureName(dump), dumpSyx(dump))}>Download .syx</button>
        </div>
      )}
    </Box>
  );
}
