/**
 * The MIDI log: every message between the page and the unit, both ways, with its time, its first bytes in hex and
 * what it means in words. It records from the moment the page loads, whichever view is shown (src/core/midilog.ts);
 * this view only shows it. Regular reads and long transfers are folded into one counting line each, unless "Every
 * message" is on. Copy as text puts it on the clipboard for a bug report; there is no download.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { GROUP_NAMES } from "../core/midimeaning";
import { reportUrl } from "./report";
import { LOG_CAP_BYTES, arrow, clock, midiLog, type LogLine, type MidiLog } from "../core/midilog";

/** This page and its version. */
export const PAGE = `SR-18 Librarian ${typeof __PAGE_VERSION__ === "string" ? __PAGE_VERSION__ : "dev"}`;

/** The copy's first lines: the page's version, the unit's firmware build as last checked, the browser. */
export function reportHeader(firmware: string, nav: Navigator | undefined = globalThis.navigator): string[] {
  return [
    `${PAGE} · MIDI log`,
    `Firmware: ${firmware}`,
    `Browser: ${nav?.userAgent ?? "unknown"}`,
    `Copied: ${new Date().toISOString()}`,
  ];
}

function Line({ l }: { l: LogLine }) {
  if (l.count > 1 && l.group) {
    const secs = ((l.tLast - l.t) / 1000).toFixed(1);
    return (
      <li class="mlog-line folded">
        <span class="mlog-t">{clock(l.at)}</span>
        <span class="mlog-dir" title="both ways">
          ⇄
        </span>
        <span class="mlog-text">
          <b>{GROUP_NAMES[l.group]}</b>: {l.count.toLocaleString("en")} messages ({l.outs.toLocaleString("en")} out,{" "}
          {l.ins.toLocaleString("en")} in), {l.bytes.toLocaleString("en")} bytes over {secs} s.{" "}
          <span class="muted">
            Last: {arrow(l.dir)} {l.text}
          </span>
        </span>
        <span class="mlog-hex mono">{l.hex}</span>
      </li>
    );
  }
  return (
    <li class={`mlog-line ${l.dir}`}>
      <span class="mlog-t">{clock(l.at)}</span>
      <span class="mlog-dir" title={l.dir === "out" ? "to the unit" : "from the unit"}>
        {arrow(l.dir)}
      </span>
      <span class="mlog-text">{l.text}</span>
      <span class="mlog-hex mono">{l.hex}</span>
    </li>
  );
}

export function MidiLogView(props: { firmware: string; log?: MidiLog }) {
  const log = props.log ?? midiLog;
  const [, setTick] = useState(0);
  const [every, setEvery] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [copyText, setCopyText] = useState<string | null>(null);

  useEffect(() => log.subscribe(() => setTick((n) => n + 1)), [log]);

  // The list keeps to its newest line while it is scrolled to the bottom; scrolled up, it stays where it is.
  const list = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  });

  const ring = every ? log.all : log.folded;
  const lines = ring.lines;

  async function copy() {
    const text = log.toText({ every, header: reportHeader(props.firmware) });
    setCopyText(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(`Copied ${lines.length} line${lines.length === 1 ? "" : "s"}, with the page's version, the firmware and the browser at the top.`);
    } catch {
      // no clipboard (a page without the permission): show it to copy by hand
      setCopied("The browser didn't let the page copy: select the text below and copy it.");
      setCopyText(text);
    }
  }

  return (
    <section class="card mlog">
      <h2>MIDI log</h2>
      <p class="muted">
        Every message between this page and the unit, both ways, as it crosses the MIDI port: what was sent (→) and what
        came back (←), with its time, its first 16 bytes in hex and what it means. It runs on every view of the page
        (installs too) and for the Demo units, from the moment the page opened. Firmware and file blocks are shown by
        size and load address only, never their contents.
      </p>
      <div class="row mlog-bar">
        <label>
          <input type="checkbox" checked={every} onChange={(e) => setEvery((e.target as HTMLInputElement).checked)} /> Every message
        </label>
        <button type="button" onClick={() => log.setPaused(!log.paused)} aria-pressed={log.paused}>
          {log.paused ? "Resume" : "Pause"}
        </button>
        <button type="button" onClick={() => log.clear()}>
          Clear
        </button>
        <button type="button" class="primary" onClick={() => void copy()}>
          Copy as text
        </button>
        <a class="report" href={reportUrl(PAGE, props.firmware)} target="_blank" rel="noopener noreferrer">
          Report a bug
        </a>
      </div>
      <p class="muted small">
        {every
          ? "Each message on its own line."
          : "Regular reads (the Panel's) and long transfers (a backup, a firmware update, a write) are folded into one line each that counts them; switch on Every message to see each one."}{" "}
        The log keeps the last {(LOG_CAP_BYTES / 1024).toFixed(0)} KB of MIDI, both ways together; older lines go first.
      </p>
      {log.paused && (
        <p class="warn" role="status">
          Paused: new messages are not logged{log.skipped ? ` (${log.skipped.toLocaleString("en")} went by so far)` : ""}.
        </p>
      )}
      {copied && <p class="muted" role="status">{copied}</p>}
      {copyText !== null && <textarea class="mlog-copy mono" readOnly rows={8} value={copyText} aria-label="The log as text" />}
      {ring.dropped.messages > 0 && (
        <p class="muted small">
          {ring.dropped.messages.toLocaleString("en")} earlier messages ({ring.dropped.bytes.toLocaleString("en")} bytes) went by and are
          no longer kept.
        </p>
      )}
      {lines.length === 0 ? (
        <p class="muted">Nothing yet. Check unit (or any step that talks to the unit) and its messages show here.</p>
      ) : (
        <ol
          class="mlog-list"
          aria-label="MIDI messages, oldest first"
          ref={list}
          onScroll={(e) => {
            const el = e.currentTarget as HTMLOListElement;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
        >
          {lines.map((l) => (
            <Line key={l.id} l={l} />
          ))}
        </ol>
      )}
    </section>
  );
}
