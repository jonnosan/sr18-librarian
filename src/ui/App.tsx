import { useEffect, useRef, useState } from "preact/hooks";
import type { PingState } from "../core/monitor";
import { listPorts, midiSupport, openMidi, type PortChoice } from "../core/port";
import { cableTest, type CableResult } from "../core/selftest";
import { DumpCatcher, dumpSyx, type CapturedDump } from "../core/capture";
import { DEMOS, DEMO_LABEL, demoConnection, demoDump, midiConnection, type Connection } from "./connection";
import { MemoryStores, dumpStatus, type DumpStatus, type Stores } from "../rom/dumpstore";
import { OpfsStores, opfsSupported } from "../rom/opfs";
import { BackupView } from "./BackupView";
import { LibraryView } from "./LibraryView";
import { FirmwareView } from "./FirmwareView";
import { RecoveryView } from "./RecoveryView";
import { download } from "./download";

const REAL = "midi";
const TRIES = 3;
const LINKS = {
  me: "https://github.com/jonnosan",
  jtxRemote: "https://github.com/jonnosan/jtx-remote",
  findings: "https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18",
  source: "https://github.com/jonnosan/sr18-librarian",
};

type Check =
  | { phase: "idle" }
  | { phase: "running"; attempt: number }
  | { phase: "done"; result: PingState; tries: number; port: string; cable?: CableResult | "running" }
  | { phase: "failed"; message: string };

function Untested() {
  return <span class="tag" title="Not yet tried on a real unit through the browser">untested</span>;
}

function monitorText(s: PingState): string {
  return s.state === "ok" ? `V2.07 monitor (${s.ver},${s.sig})` : s.state === "error" ? "error reply" : "no answer";
}

type View = "check" | "firmware" | "backup" | "library" | "recovery";

/** The Demo unit takes a firmware update or a recovery this many times faster than the MIDI line. */
export const DEMO_LOADER_SPEED = 10;

function defaultStores(): Stores {
  return opfsSupported() ? new OpfsStores() : new MemoryStores();
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export function App(props: { stores?: Stores; demoSpeed?: number } = {}) {
  const [stores, setStores] = useState<Stores>(() => props.stores ?? defaultStores());
  const [dumping, setDumping] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const busy = dumping || flashing || recovering;
  const demoSpeed = props.demoSpeed ?? DEMO_LOADER_SPEED;

  // OPFS can be there and still refuse (Firefox private windows, a worker the browser will not start): keep the
  // backup in memory then, and the step 3 card says so.
  useEffect(() => {
    if (stores.kind !== "opfs") return;
    let live = true;
    stores.labels().catch(() => live && setStores(new MemoryStores()));
    return () => {
      live = false;
    };
  }, [stores]);
  const support = midiSupport();
  const [source, setSource] = useState<string>(support.ok ? REAL : (DEMOS[0]?.id ?? ""));
  const [access, setAccess] = useState<MIDIAccess | null>(null);
  const [midiError, setMidiError] = useState<string | null>(null);
  const [ports, setPorts] = useState<{ inputs: PortChoice[]; outputs: PortChoice[] }>({ inputs: [], outputs: [] });
  const [inId, setInId] = useState("");
  const [outId, setOutId] = useState("");
  const [conn, setConn] = useState<Connection | null>(null);
  const [check, setCheck] = useState<Check>({ phase: "idle" });
  const [view, setView] = useState<View>("check");
  const [realLabel, setRealLabel] = useState("My SR-18");
  const [dumpsChanged, setDumpsChanged] = useState(0);
  const [backup, setBackup] = useState<DumpStatus | null>(null);
  const label = conn?.label ?? (source === REAL ? realLabel : DEMO_LABEL);

  useEffect(() => {
    let live = true;
    dumpStatus(stores.open(label)).then(
      (s) => live && setBackup(s),
      () => live && setBackup(null),
    );
    return () => {
      live = false;
    };
  }, [stores, label, dumpsChanged]);

  // MIDI access and the port lists
  async function askMidi() {
    setMidiError(null);
    try {
      const a = await openMidi();
      const refresh = () => {
        const l = listPorts(a);
        setPorts(l);
        setInId((cur) => (l.inputs.some((p) => p.id === cur) ? cur : (l.inputs[0]?.id ?? "")));
        setOutId((cur) => (l.outputs.some((p) => p.id === cur) ? cur : (l.outputs[0]?.id ?? "")));
      };
      a.onstatechange = refresh;
      refresh();
      setAccess(a);
    } catch (e) {
      setMidiError(
        e instanceof DOMException && (e.name === "SecurityError" || e.name === "NotAllowedError")
          ? "The browser refused MIDI with SysEx. Allow it for this site (the icon in the address bar), then try again."
          : `MIDI could not be opened: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // (re)connect when the choice changes
  useEffect(() => {
    let cancelled = false;
    let made: Connection | null = null;
    setCheck({ phase: "idle" });
    if (source !== REAL) {
      made = demoConnection(source);
      setConn(made);
    } else if (access && inId && outId) {
      midiConnection(access, inId, outId).then(
        (c) => {
          if (cancelled) c.port.close();
          else {
            made = c;
            setConn(c);
          }
        },
        (e) => setMidiError(e instanceof Error ? e.message : String(e)),
      );
    } else setConn(null);
    return () => {
      cancelled = true;
      if (made?.kind === "midi") made.port.close();
    };
  }, [source, access, inId, outId]);

  async function runCheck() {
    // Never while a firmware update or a recovery holds the unit: a ping (and the cable test) to the boot loader
    // between its blocks could hang it part-way.
    if (!conn || busy) return;
    try {
      let result: PingState = { state: "silent" };
      let tries = 0;
      for (tries = 1; tries <= TRIES; tries++) {
        setCheck({ phase: "running", attempt: tries });
        result = await conn.unit.pingState();
        if (result.state !== "silent") break;
      }
      tries = Math.min(tries, TRIES);
      const done: Check = { phase: "done", result, tries, port: conn.port.label };
      if (result.state !== "silent") return setCheck(done);
      setCheck({ ...done, cable: "running" });
      const cable = await conn.unit.exclusive(() => cableTest(conn.port));
      setCheck({ ...done, cable });
    } catch (e) {
      setCheck({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
    }
  }

  const status = check.phase === "done" ? check.result : null;

  return (
    <div class="page">
      <header class="top">
        <div class="brand">
          <h1>SR-18 Librarian</h1>
          <span class={`dot ${status?.state ?? "none"}`} aria-hidden="true" />
          <span class="status">{status ? monitorText(status) : conn ? "not checked" : "no unit chosen"}</span>
        </div>
        <div class="row">
          <label>
            Unit{" "}
            <select value={source} disabled={busy} onChange={(e) => setSource((e.target as HTMLSelectElement).value)}>
              <option value={REAL} disabled={!support.ok}>
                A real SR-18 over MIDI
              </option>
              {DEMOS.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          {source === REAL && support.ok && !access && (
            <button onClick={askMidi}>Allow MIDI access</button>
          )}
          {source === REAL && access && (
            <>
              <label>
                MIDI in{" "}
                <select value={inId} disabled={busy} onChange={(e) => setInId((e.target as HTMLSelectElement).value)}>
                  {ports.inputs.length === 0 && <option value="">(no inputs)</option>}
                  {ports.inputs.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                MIDI out{" "}
                <select value={outId} disabled={busy} onChange={(e) => setOutId((e.target as HTMLSelectElement).value)}>
                  {ports.outputs.length === 0 && <option value="">(no outputs)</option>}
                  {ports.outputs.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button class="primary" disabled={!conn || check.phase === "running" || busy} onClick={runCheck}>
            Check unit
          </button>
        </div>
        <nav class="steps" aria-label="Steps">
          <StepLink view="check" current={view} go={setView}>
            1 Check
          </StepLink>
          <span class="sep">›</span>
          <StepLink view="firmware" current={view} go={setView}>
            2 Firmware
          </StepLink>
          <span class="sep">›</span>
          <StepLink view="backup" current={view} go={setView}>
            3 Back up ROM
          </StepLink>
          <span class="sep">›</span>
          <span class="step off" title="Coming in a later version">4 Banks <em>coming</em></span>
          <span class="extras">
            <StepLink view="library" current={view} go={setView}>
              Library
            </StepLink>{" "}
            · <span class="step off">Restore</span> ·{" "}
            <StepLink view="recovery" current={view} go={setView}>
              Recovery
            </StepLink>
          </span>
        </nav>
      </header>

      <main>
        {!support.ok && <BrowserStop reason={support.reason} />}
        {midiError && <p class="note bad">{midiError}</p>}
        {source !== REAL && (
          <p class="note">
            This is a simulated SR-18 in your browser, for trying the page without hardware. Nothing is sent to any
            MIDI port.
          </p>
        )}

        {view === "check" && (
          <>
            <section class="card">
              <h2>1. Check unit</h2>
              <CheckView
                check={check}
                backup={backup}
                goBackup={() => setView("backup")}
                goFirmware={() => setView("firmware")}
                recheck={runCheck}
                busy={busy}
              />
            </section>

            {conn && <CaptureCard conn={conn} />}

            <section class="card muted">
              <h2>Coming next</h2>
              <ol class="plain">
                <li>
                  <b>4 Banks</b>: put your own samples on a user Drum Set.
                </li>
                <li>
                  <b>Restore</b>: put the whole factory sound ROM back from your backup.
                </li>
              </ol>
            </section>
          </>
        )}
        {/* Kept alive (hidden) while a backup runs, so looking at another view does not stop it. */}
        {(view === "backup" || dumping) && (
          <div hidden={view !== "backup"}>
            <BackupView
              conn={conn}
              stores={stores}
              label={label}
              setLabel={setRealLabel}
              onChanged={() => setDumpsChanged((n) => n + 1)}
              onRunning={setDumping}
            />
          </div>
        )}
        {(view === "firmware" || flashing) && (
          <div hidden={view !== "firmware"}>
            <FirmwareView conn={conn} demoSpeed={demoSpeed} onRunning={setFlashing} />
          </div>
        )}
        {(view === "recovery" || recovering) && (
          <div hidden={view !== "recovery"}>
            <RecoveryView
              conn={conn}
              stores={stores}
              label={label}
              demoSpeed={demoSpeed}
              onRunning={setRecovering}
              goBackup={() => setView("backup")}
            />
          </div>
        )}
        {view === "library" && (
          <LibraryView conn={conn} stores={stores} label={label} dumpsChanged={dumpsChanged} dumping={busy} />
        )}
      </main>

      <footer>
        by <a href={LINKS.me}>Jonno</a> · built on <a href={LINKS.jtxRemote}>jtx-remote</a> ·{" "}
        <a href={LINKS.findings}>how the SR-18 works</a> · <a href={LINKS.source}>source</a>
        <br />
        No Alesis bytes are shipped with this page; your files stay in your browser. Not made or endorsed by Alesis.
      </footer>
    </div>
  );
}

function BrowserStop({ reason }: { reason: "no-webmidi" | "safari" | "insecure" }) {
  const text =
    reason === "safari"
      ? "Safari has no Web MIDI, so this page cannot reach an SR-18 from it. Use Chrome or Edge on a desktop computer."
      : reason === "insecure"
        ? "Web MIDI needs a secure (https) page. Open this page at https://sr18.jamtronix.com."
        : "This browser has no Web MIDI, so this page cannot reach an SR-18 from it. Use Chrome or Edge on a desktop computer.";
  return (
    <div class="note bad stop" role="alert">
      <b>This browser can't talk MIDI.</b> {text} The Demo unit still works here. (Firefox has Web MIDI behind a
      site permission: <Untested />.)
    </div>
  );
}

function StepLink(props: { view: View; current: View; go: (v: View) => void; children: preact.ComponentChildren }) {
  return (
    <button
      class={`step link${props.view === props.current ? " current" : ""}`}
      aria-current={props.view === props.current ? "page" : undefined}
      onClick={() => props.go(props.view)}
    >
      {props.children}
    </button>
  );
}

function backupText(b: DumpStatus | null): string {
  if (!b || (!b.bytes && !b.sums)) return "none in this browser";
  if (b.done === 32) return b.sums ? "complete, with SHA256SUMS" : "all 32 banks, no SHA256SUMS";
  return `${b.done} of 32 banks so far`;
}

function CheckView({
  check,
  backup,
  goBackup,
  goFirmware,
  recheck,
  busy,
}: {
  check: Check;
  backup: DumpStatus | null;
  goBackup: () => void;
  goFirmware: () => void;
  recheck: () => void;
  busy: boolean;
}) {
  if (check.phase === "idle") {
    return <p>Connect the SR-18's MIDI IN and OUT to your interface, choose the ports above, then Check unit.</p>;
  }
  if (check.phase === "running") return <p class="busy">Asking the unit… (try {check.attempt} of {TRIES})</p>;
  if (check.phase === "failed") return <p class="bad">The check stopped: {check.message}</p>;
  const r = check.result;
  if (r.state === "ok") {
    return (
      <div>
        <p class="ok">✓ The SR-18 answers on {check.port}.</p>
        <dl class="facts">
          <dt>Firmware</dt>
          <dd>
            V2.07 (monitor {r.ver},{r.sig})
          </dd>
          <dt>ROM backup</dt>
          <dd>
            {backupText(backup)}{" "}
            {!(backup?.done === 32 && backup.sums) && (
              <button class="link" onClick={goBackup}>
                → step 3
              </button>
            )}
          </dd>
        </dl>
      </div>
    );
  }
  if (r.state === "error") {
    return (
      <div>
        <p class="warn">
          ! Something on {check.port} speaks the V2.07 monitor, but it answered the ping with an error
          {r.op === null ? "" : ` (refused op ${r.op})`}.
        </p>
        <p>
          It is most likely an SR-18 on V2.07 in a state it can't answer from. Switch it off and on, then check again.
          If it stays this way, the reply may be coming from another device on the same port.
        </p>
      </div>
    );
  }
  return (
    <div>
      <p class="bad">
        ✗ No answer within 0.5 s (tried {check.tries} time{check.tries === 1 ? "" : "s"}).
      </p>
      <p>
        Either the unit runs stock firmware (V1.01 or V1.02, which answer nothing over MIDI), or the cable is wrong.
      </p>
      <CableView cable={check.cable} />
      <p>
        To see the version: switch the SR-18 off, then hold SYSTEM SETUP while switching it on. The screen shows
        VERSION V1.02 (stock) or V2.07, then SOUNDROM.
      </p>
      <div class="row">
        <button onClick={goFirmware}>It says V1.0x → go to step 2</button>
        <button disabled={busy} onClick={recheck}>
          It says V2.07 → check again
        </button>
      </div>
    </div>
  );
}

function CableView({ cable }: { cable?: CableResult | "running" }) {
  if (!cable) return null;
  if (cable === "running") return <p class="busy">Cable test: sending one SysEx…</p>;
  const n = cable.echoes;
  const verdict =
    cable.verdict === "one"
      ? "✓ (cable OK, no loop). The SR-18's MIDI THRU is on and the cables reach it both ways."
      : cable.verdict === "loop"
        ? `✗ a MIDI loop: one message came back ${n} times. Check for THRU on the SR-18 and a software or interface THRU routing the same port back.`
        : "no echo. With MIDI THRU off on the SR-18 that is expected and tells nothing; with it on, a cable is missing or in the wrong socket (SR-18 OUT to interface IN, interface OUT to SR-18 IN).";
  return (
    <p>
      Cable test <Untested />: the page sent 1 SysEx; with MIDI THRU on it came back {n} time{n === 1 ? "" : "s"}{" "}
      {verdict}
    </p>
  );
}

function CaptureCard({ conn }: { conn: Connection }) {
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

  return (
    <section class="card">
      <h2>
        Optional: capture a user-memory backup <Untested />
      </h2>
      <p>
        The SR-18 can send all its user patterns, songs and Drum Sets out of its MIDI OUT. This page listens and keeps
        the dump as a .syx file, in this tab only: download it to keep it. Nothing is sent to the unit.
      </p>
      {!listening && (
        <button onClick={start} disabled={!conn}>
          Capture a user-memory backup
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
              Its header names {dump.versions.join(", ")} <Untested /> (on V1.02 these are the firmware and boot
              versions).
            </p>
          )}
          <button onClick={() => download(`sr18-user-memory-${stamp(dump.at)}.syx`, dumpSyx(dump))}>Download .syx</button>
        </div>
      )}
    </section>
  );
}
