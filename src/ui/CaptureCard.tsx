/**
 * Capturing a user-memory backup: the page listens while the SR-18 sends SEND OUT MIDI from its own panel (System
 * Setup page 17). Backup & restore offers it on its own; the Drum Sets gate offers it before a Drum Set replaces the
 * user memory.
 */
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

export function CaptureCard({
  conn,
  onCaptured,
  compact,
}: {
  conn: Connection;
  /** Told when a whole dump (or a part one) has come in. */
  onCaptured?: (d: CapturedDump) => void;
  /** Inside another card (the Drum Sets gate): no card of its own, no heading. */
  compact?: boolean;
}) {
  const [listening, setListening] = useState(false);
  const [packets, setPackets] = useState<number | null>(null);
  const [dump, setDump] = useState<CapturedDump | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    stopRef.current?.();
    stopRef.current = null;
    setListening(false);
    setPackets(null);
  }, [conn]);

  function start() {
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
    stopRef.current = conn.port.listen((m) => catcher.feed(m));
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
        <button onClick={start} disabled={!conn}>
          Save your patterns &amp; songs
        </button>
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
