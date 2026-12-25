import { useEffect, useRef, useState } from "preact/hooks";
import { PING_INTERVAL_MS, type PingState } from "../core/monitor";
import { REPLY, parse } from "../core/wire";
import { listPorts, midiSupport, openMidi, samePort, type PortChoice } from "../core/port";
import { cableTest, type CableResult } from "../core/selftest";
import { dumpSyx, type CapturedDump } from "../core/capture";
import { DEMOS, DEMO_LABEL, buildOf, demoConnection, midiConnection, type Connection, type Feature } from "./connection";
import { MemoryStores, dumpStatus, type DumpStatus, type Stores } from "../rom/dumpstore";
import { OpfsStores, opfsSupported } from "../rom/opfs";
import { BackupView } from "./BackupView";
import { LibraryView } from "./LibraryView";
import { FirmwareView } from "./FirmwareView";
import { RecoveryView } from "./RecoveryView";
import { BanksView } from "./BanksView";
import { RestoreView } from "./RestoreView";
import { RemotePanelView } from "./RemotePanelView";
import { PanelStrip, WholePanel } from "./PanelStrip";
import { usePanelLive } from "./panelLive";
import { keysFor } from "./panelKeys";
import { MidiLogView, PAGE } from "./MidiLogView";
import { reportUrl } from "./report";
import { HelpView } from "./HelpView";
import { CaptureCard, captureName, capturing } from "./CaptureCard";
import { HEADER_NAMES } from "../core/monitor";
import { Xr20Note, productText, type Found } from "./product";
import { IfUntested, Untested } from "./Untested";

const REAL = "midi";
const TRIES = 3;
/** A unit that answered is pinged this often when nothing else has heard from it meanwhile. */
export const WATCH_MS = 5_000;
/** A unit that stopped answering is pinged this often until it answers again. */
export const RETRY_MS = PING_INTERVAL_MS;
const LINKS = {
  me: "https://github.com/jonnosan",
  jtxRemote: "https://github.com/jonnosan/jtx-remote",
  findings: "https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18",
  source: "https://github.com/jonnosan/sr18-librarian",
  firmware: "https://github.com/jonnosan/sr18-librarian/tree/main/firmware",
};

type Check =
  | { phase: "idle" }
  | { phase: "running"; attempt: number }
  | { phase: "done"; result: PingState; tries: number; port: string; cable?: CableResult | "running" | { failed: string }; found?: Found }
  | { phase: "failed"; message: string };

function monitorText(s: PingState): string {
  if (s.state !== "ok") return s.state === "error" ? "error reply" : "no answer";
  const b = buildOf(s);
  return b ? `${b.name} monitor (${s.ver},${s.sig})` : `unknown build (${s.ver},${s.sig})`;
}

/** The firmware build in words, for the status line (null: nothing answered). */
export function buildText(s: PingState | null): string | null {
  if (s?.state !== "ok") return null;
  const b = buildOf(s);
  return b
    ? `firmware ${b.name} (monitor version ${s.ver}, signature ${s.sig})`
    : `a firmware build this page doesn't know (monitor version ${s.ver}, signature ${s.sig})`;
}

/**
 * What the page knows of the unit besides the last check: a Firmware step has it (or just had it), or it stopped
 * answering after it had answered.
 */
export type Link = "ok" | "lost" | "firmware" | "firmware-ended";

/** What the header says of the unit, in owners' words; `monitorText` goes in its tooltip. */
export function headerText(s: PingState | null, found: Found | null, conn: boolean, unplugged = false, link: Link = "ok"): string {
  if (unplugged) return "MIDI port unplugged";
  if (conn && link === "firmware") return "in the Firmware tab's hands: checked again when that step is over";
  if (conn && link === "firmware-ended") return "not checked since the Firmware step: switch it off and on, then Check unit";
  if (!s) return conn ? "not checked" : "no unit chosen";
  if (s.state === "ok") {
    const name = found?.ok && found.id.key === "xr20" ? "XR20" : found?.ok && found.id.key === null ? "unit" : "SR-18";
    const b = buildOf(s);
    if (link === "lost") return `${b ? name : "the unit"} stopped answering: trying again every ${Math.round(RETRY_MS / 1000)} s`;
    if (!b) return "answers, but on an unknown build";
    return `${name} on ${b.name} ✓`;
  }
  return s.state === "error" ? "answers with an error" : "no answer (stock firmware, or the cable)";
}

/** The firmware build as last checked, for the MIDI log's copy (no port names, no serial numbers). */
export function firmwareText(s: PingState | null, found: Found | null, conn: Connection | null, unplugged = false): string {
  if (!conn) return "no unit chosen";
  const what = conn.kind === "demo" ? "Demo unit" : "real unit";
  if (unplugged) return `${what}, MIDI port unplugged`;
  if (!s) return `${what}, not checked`;
  const product = found?.ok ? ` · ${found.id.product}` : "";
  return `${what}, ${monitorText(s)}${product}`;
}

/** The tabs, in the bar's order; each has its URL hash (#panel ...). The start screen has none. */
export const TABS = [
  { id: "panel", label: "Panel" },
  { id: "sounds", label: "Sounds" },
  { id: "drumsets", label: "Drum Sets" },
  { id: "backup", label: "Backup & restore" },
  { id: "firmware", label: "Firmware" },
  { id: "log", label: "MIDI log" },
  { id: "help", label: "Help" },
] as const;
export type Tab = (typeof TABS)[number]["id"];
type Where = "start" | Tab;

/**
 * The tab a URL hash names, or the start screen. A place inside a tab is `#<tab>-<place>` (Help's contents:
 * `#help-credits`), and stays on that tab.
 */
export function whereOf(hash: string): Where {
  const h = hash.replace(/^#/, "");
  return (TABS.find((t) => t.id === h || h.startsWith(`${t.id}-`))?.id as Tab | undefined) ?? "start";
}

const tabLabel = (t: Tab) => TABS.find((x) => x.id === t)?.label ?? t;

/** Scroll to the place a `#<tab>-<place>` hash names (Help's contents), once the tab has drawn it. */
function scrollToHashPlace() {
  if (typeof location === "undefined") return;
  const id = location.hash.replace(/^#/, "");
  if (!id || TABS.some((t) => t.id === id)) return;
  setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ block: "start" }), 0);
}

/** The Demo unit takes a firmware update or a recovery this many times faster than the MIDI line. */
export const DEMO_LOADER_SPEED = 10;

function defaultStores(): Stores {
  return opfsSupported() ? new OpfsStores() : new MemoryStores();
}

export function App(props: { stores?: Stores; demoSpeed?: number; watchMs?: number; retryMs?: number } = {}) {
  const [stores, setStores] = useState<Stores>(() => props.stores ?? defaultStores());
  const [dumping, setDumping] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [writing, setWriting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [listening, setListening] = useState(capturing.on);
  useEffect(() => capturing.watch(() => setListening(capturing.on)), []);
  const busy = dumping || flashing || recovering || writing || restoring || listening;
  /** What is using the unit, for disabled buttons' tooltips. */
  const busyWhat = dumping
    ? "a ROM backup is running (Backup & restore)"
    : flashing
      ? "a firmware update is running (Firmware)"
      : recovering
        ? "a recovery is running (Firmware)"
        : writing
          ? "a Drum Set write is running (Drum Sets)"
          : restoring
            ? "a restore is running (Backup & restore)"
            : listening
              ? "the page is listening for the unit's SEND OUT MIDI"
              : "";
  const busyTitle = busy ? `Not now: ${busyWhat}. It waits until that is done.` : undefined;
  /** The long job in a few words, for the strip ("busy: backing up"). */
  const busyJob = dumping
    ? "backing up"
    : flashing
      ? "sending firmware"
      : recovering
        ? "recovering"
        : writing
          ? "writing a Drum Set"
          : restoring
            ? "restoring"
            : listening
              ? "listening for SEND OUT MIDI"
              : null;
  /** The running backup's progress, for the banner on other pages. */
  const [backupProgress, setBackupProgress] = useState<string | null>(null);
  /** The user-memory backup captured in this session (Backup & restore, or the Drum Sets gate). */
  const [captured, setCaptured] = useState<CapturedDump | null>(null);
  const demoSpeed = props.demoSpeed ?? DEMO_LOADER_SPEED;

  // OPFS can be there and still refuse (Firefox private windows, a worker the browser will not start): keep the
  // backup in memory then, and the ROM backup card says so.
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
  // The ports the user chose ("" until they do: the page never picks one), and their names, to find the same device
  // again if it comes back with a new id.
  const [inId, setInId] = useState("");
  const [outId, setOutId] = useState("");
  const chosen = useRef({ inName: "", outName: "" });
  /** The ids listed while each chosen port was there (or before one was chosen): never taken for it when it goes. */
  const listed = useRef({ in: new Set<string>(), out: new Set<string>() });
  const [conn, setConn] = useState<Connection | null>(null);
  const [check, setCheck] = useState<Check>({ phase: "idle" });
  /** Which product Check unit found on this connection (the app's product byte), or null before a check answers. */
  const [found, setFound] = useState<Found | null>(null);
  const [where, setWhere] = useState<Where>(() => (typeof location === "undefined" ? "start" : whereOf(location.hash)));
  /** The tab last shown, for the start screen's way back to the tabs. */
  const lastTab = useRef<Tab>("panel");
  if (where !== "start") lastTab.current = where;
  /** Where the page is now, for a check that ends later. */
  const whereNow = useRef<Where>(where);
  whereNow.current = where;
  /** On the start screen: the Connect way is open (its port pickers and Check unit). */
  const [connecting, setConnecting] = useState(false);
  /** The Demo unit the start screen offers. */
  const [demoPick, setDemoPick] = useState<string>(DEMOS[0]?.id ?? "");
  /** Check the unit as soon as its connection is made (the demo way in), then show the Panel. */
  const autoCheck = useRef(false);
  /** A check that answers as V2.07 moves to the Panel tab (the ways in from the start screen). */
  const toPanelOnOk = useRef(false);
  /** The check's result is hidden until the next check (its close button). */
  const [checkHidden, setCheckHidden] = useState(false);
  /** The unit answered, then stopped answering: the page pings it every RETRY_MS until it answers again. */
  const [lost, setLost] = useState(false);
  const lostNow = useRef(false);
  lostNow.current = lost;
  /** Bumped when a lost unit answers again: the Panel starts over, Live on. */
  const [panelKey, setPanelKey] = useState(0);
  /** A Firmware step (an update, going back to stock, a recovery) holds the unit, or has just let it go. */
  const [fwStep, setFwStep] = useState<null | "running" | "ended">(null);
  /** The Firmware tab reported its own check during this step (onChecked). */
  const fwChecked = useRef(false);
  /** The sector a stopped write named, for Recovery to start on (null: its own default). */
  const [recoverySector, setRecoverySector] = useState<number | null>(null);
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
      // A port coming or going never moves the page to another port: the chosen one stays chosen (shown as
      // unplugged while it is gone) and is taken up again when it returns, by its id or else by its exact name.
      const refresh = () => {
        const l = listPorts(a);
        setPorts(l);
        const follow = (side: "in" | "out", list: PortChoice[], name: string) => (cur: string) => {
          const next = samePort(list, cur, name, listed.current[side]);
          if (!next || list.some((p) => p.id === next)) listed.current[side] = new Set(list.map((p) => p.id));
          return next;
        };
        setInId(follow("in", l.inputs, chosen.current.inName));
        setOutId(follow("out", l.outputs, chosen.current.outName));
      };
      a.onstatechange = refresh;
      refresh();
      setAccess(a);
    } catch (e) {
      setMidiError(
        e instanceof DOMException && (e.name === "SecurityError" || e.name === "NotAllowedError")
          ? "The browser refused MIDI with SysEx. Allow it for this site (the icon in the address bar), then try again, or try the Demo unit (on the start screen) to try the page without hardware."
          : `MIDI could not be opened: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  function pick(side: "in" | "out", id: string) {
    const list = side === "in" ? ports.inputs : ports.outputs;
    const name = list.find((p) => p.id === id)?.name ?? "";
    if (side === "in") {
      chosen.current.inName = name;
      setInId(id);
    } else {
      chosen.current.outName = name;
      setOutId(id);
    }
  }

  /** A chosen port is gone (unplugged, or its interface switched off). */
  const lostIn = !!inId && !ports.inputs.some((p) => p.id === inId);
  const lostOut = !!outId && !ports.outputs.some((p) => p.id === outId);
  const unplugged = source === REAL && !!access && (lostIn || lostOut);
  /** Why the current connection ends, for whatever was using it. */
  const endWhy = useRef("another MIDI port was chosen");
  endWhy.current = unplugged ? "the MIDI port was unplugged" : "another MIDI port was chosen";
  /** The port went and came back: check the unit again by itself (pings only). */
  const rejoin = useRef(false);
  useEffect(() => {
    if (unplugged) rejoin.current = true;
  }, [unplugged]);

  // (re)connect when the choice changes, or the chosen port goes or comes back. The connection that ends stops
  // every request and stream on it (polling, a backup, a write, a firmware send).
  useEffect(() => {
    let cancelled = false;
    let made: Connection | null = null;
    setCheck({ phase: "idle" });
    setFound(null);
    setLost(false);
    setFwStep(null);
    if (source !== REAL) {
      made = demoConnection(source);
      setConn(made);
      if (autoCheck.current) {
        autoCheck.current = false;
        void runCheck(made);
      }
    } else if (access && inId && outId && !unplugged) {
      midiConnection(access, inId, outId).then(
        (c) => {
          if (cancelled) c.end(endWhy.current);
          else {
            made = c;
            setConn(c);
            if (rejoin.current) {
              rejoin.current = false;
              void runCheck(c);
            }
          }
        },
        (e) => setMidiError(e instanceof Error ? e.message : String(e)),
      );
    } else setConn(null);
    return () => {
      cancelled = true;
      if (made?.kind === "midi") made.end(endWhy.current);
    };
  }, [source, access, inId, outId, unplugged]);

  /** A capture is kept for this session and in the unit's folder in this browser (Restore lists it there). */
  function keepCapture(d: CapturedDump) {
    setCaptured(d);
    if (d.complete) void stores.open(label).put(captureName(d), dumpSyx(d)).catch(() => undefined);
  }

  /**
   * Check unit: up to TRIES pings, then, on a known build, the product byte. Nothing but pings goes to a unit that
   * hasn't answered as a build this page knows: the cable test is a button the owner presses (`runCable`).
   */
  async function runCheck(target?: Connection) {
    // Never while a firmware update or a recovery holds the unit: a ping (and the cable test) to the boot loader
    // between its blocks could hang it part-way.
    const c = target ?? conn;
    if (!c || busy) return;
    setFwStep((cur) => (cur === "ended" ? null : cur)); // the owner's own check ends "not checked since the Firmware step"
    const gone = () => c.signal.aborted; // the port went meanwhile: what this run found no longer counts
    try {
      let result: PingState = { state: "silent" };
      let tries = 0;
      setCheckHidden(false);
      for (tries = 1; tries <= TRIES; tries++) {
        setCheck({ phase: "running", attempt: tries });
        result = await c.unit.pingState();
        if (gone()) return;
        if (result.state !== "silent") break;
      }
      tries = Math.min(tries, TRIES);
      setLost(false);
      const done: Check = { phase: "done", result, tries, port: c.port.label };
      if (result.state === "ok" && buildOf(result)) {
        // Keys a port left held on this unit (its idle bytes flipped) go back first, before anything else is sent.
        await keysFor(c).restoreOrphan();
        if (gone()) return;
        const f = await identify(c);
        if (gone()) return;
        setFound(f);
        setCheck({ ...done, found: f });
        // Only from the start screen: a check made later from a tab never moves the page.
        if (toPanelOnOk.current && whereNow.current === "start") go("panel");
        toPanelOnOk.current = false;
        return;
      }
      // silence, an error, or a build this page doesn't know: the page doesn't guess, and sends nothing more
      toPanelOnOk.current = false;
      setFound(null);
      setCheck(done);
    } catch (e) {
      if (gone()) return; // the port went: the page says so already
      setCheck({ phase: "failed", message: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Which product: one read-only peek of the app's product byte. Never a refusal: an XR20 gets every step. */
  function identify(c: Connection): Promise<Found> {
    return c.unit.identify().then(
      (id) => ({ ok: true as const, id }),
      (e) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }),
    );
  }

  /** The cable test, only when the owner presses it on the silent-unit card: one SysEx no device acts on. */
  async function runCable() {
    const c = conn;
    if (!c || busy || check.phase !== "done" || check.result.state !== "silent" || check.cable === "running") return;
    const at = check;
    const put = (cable: NonNullable<Extract<Check, { phase: "done" }>["cable"]>) =>
      setCheck((cur) => (cur.phase === "done" && cur.result === at.result ? { ...cur, cable } : cur));
    put("running");
    try {
      const cable = await c.unit.exclusive(() => cableTest(c.port));
      if (!c.signal.aborted) put(cable);
    } catch (e) {
      if (!c.signal.aborted) put({ failed: e instanceof Error ? e.message : String(e) });
    }
  }

  /** Step 2's check after an update: the header shows what it found, as if Check unit had run. */
  async function adopt(result: PingState) {
    if (!conn) return;
    fwChecked.current = true;
    setFwStep((cur) => (cur === "ended" ? null : cur)); // the Firmware tab's own check, after the step ended
    setLost(false);
    const done: Check = { phase: "done", result, tries: 1, port: conn.port.label };
    if (result.state !== "ok" || !buildOf(result)) {
      setFound(null);
      return setCheck(done);
    }
    const f = await identify(conn);
    setFound(f);
    setCheck({ ...done, found: f });
  }

  // A Firmware step (update, going back to stock, the sound-ROM check, a recovery) holds the unit: what the last
  // check said no longer counts. When it lets go without a check of its own, the page checks the unit (pings only).
  const fwBusy = flashing || recovering;
  useEffect(() => {
    if (fwBusy) {
      // a new step starts unchecked; the check that follows a step (it holds the unit too) keeps what it reports
      if (fwStep !== "ended") fwChecked.current = false;
      setLost(false);
      setFwStep("running");
      return;
    }
    if (fwStep !== "running") return;
    if (fwChecked.current) return setFwStep(null);
    setFwStep("ended");
  }, [fwBusy]);
  // After a Firmware step nothing is sent by itself: the unit may still be in the boot loader (finishing its last
  // block, or waiting for the power-cycle), and a ping there has not been tried on a unit. The header says so until
  // the owner checks (Check unit, or the Firmware tab's own check).

  const status = check.phase === "done" ? check.result : null;
  const link: Link = fwStep === "running" ? "firmware" : fwStep === "ended" ? "firmware-ended" : lost ? "lost" : "ok";
  const header = headerText(status, found, !!conn, unplugged, link);
  /** What the status line says of the firmware build, in words (none while a Firmware step has the unit). */
  const build = link === "firmware" || link === "firmware-ended" || unplugged ? null : buildText(status);
  /** The build answered and is known: what it offers. Null while it isn't (silence, not checked): each view says so. */
  const known = status?.state === "ok" && !fwStep ? buildOf(status) : null;
  /** It answered as a build this page doesn't know: the page offers only Firmware, the MIDI log and Help. */
  const unknownBuild = status?.state === "ok" && !fwStep && !known;
  const offered = (f: Feature) => !unknownBuild && (!known || known.offers.has(f));

  // W6: the unit's screen and transport on every tab. The strip is drawn under the status line once a build this page
  // knows has answered (and while a long job started on one runs), never on the Panel tab (it has the whole panel),
  // never before an answer or on an unknown build: then nothing but pings goes out. The Panel, the strip and the whole
  // panel it opens share one poller (usePanelLive).
  const answeredKnown = status?.state === "ok" && !!buildOf(status);
  const panelTab = where === "panel" && offered("panel") && check.phase !== "running" && !!conn;
  const showStrip =
    where !== "start" && where !== "panel" && !!conn && !unplugged && !lost && answeredKnown && (known ? known.offers.has("panel") : busy);
  const [wholePanel, setWholePanel] = useState(false);
  useEffect(() => {
    if (!showStrip) setWholePanel(false);
  }, [showStrip]);
  useEffect(() => setWholePanel(false), [where]); // another tab chosen: the whole panel closes
  const panelLive = usePanelLive(conn, busy, panelTab || showStrip, panelKey);

  // W10: a unit that answered is watched. When nothing has been heard from it for WATCH_MS, one ping (two, if the
  // first goes unanswered); silence then means it stopped answering, and it is pinged every RETRY_MS until it answers,
  // on the same port. Pings only: nothing else goes to it meanwhile (the driver refuses until a ping answers).
  const watchMs = props.watchMs ?? WATCH_MS;
  const retryMs = props.retryMs ?? RETRY_MS;
  const watching = !!conn && status?.state === "ok" && !busy && !fwStep && check.phase === "done" && !unplugged;
  useEffect(() => {
    if (!watching || !conn) return;
    const c = conn;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let heard = performance.now();
    // a reply, or anything else the unit sends; an echo of a request (MIDI THRU on) is not the unit answering
    const off = c.port.listen((m) => {
      const p = parse(m);
      if (!p || p.op >= REPLY) heard = performance.now();
    });
    const wait = (ms: number) => new Promise<void>((r) => (timer = setTimeout(r, ms)));
    const ping = () => c.unit.pingState().catch(() => null);
    void (async () => {
      while (!stop) {
        await wait(lostNow.current ? retryMs : watchMs);
        if (stop) return;
        if (!lostNow.current && performance.now() - heard < watchMs) continue;
        let s = await ping();
        if (!stop && !lostNow.current && s?.state === "silent") s = await ping();
        if (stop || c.signal.aborted || !s) return;
        if (s.state === "silent") {
          if (!lostNow.current) setLost(true);
        } else if (s.state === "ok") {
          heard = performance.now();
          if (lostNow.current) {
            setLost(false);
            setPanelKey((n) => n + 1); // the Panel starts over: Live comes back on
            setCheck((cur) => (cur.phase === "done" ? { ...cur, result: s } : cur));
            if (!buildOf(s)) setFound(null);
          }
        }
      }
    })();
    return () => {
      stop = true;
      clearTimeout(timer);
      off();
    };
  }, [watching, conn, watchMs, retryMs]);

  // The status line and the tabs stay at the top of the window (sticky): a place scrolled to lands below them.
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const h = headerRef.current;
    const root = document.documentElement;
    if (!h) return void root.style.removeProperty("--hdr");
    const set = () => root.style.setProperty("--hdr", `${Math.ceil(h.getBoundingClientRect().height)}px`);
    set();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(set);
    ro.observe(h);
    return () => ro.disconnect();
  }, [where === "start"]);

  // the URL hash names the tab: reload and the browser's back and forward keep it
  useEffect(() => {
    const on = () => {
      setWhere(whereOf(location.hash));
      scrollToHashPlace();
    };
    scrollToHashPlace(); // a reload on #help-credits
    window.addEventListener("hashchange", on);
    window.addEventListener("popstate", on);
    return () => {
      window.removeEventListener("hashchange", on);
      window.removeEventListener("popstate", on);
    };
  }, []);

  /** Show a tab (its hash in the URL), and scroll to `anchor` in it if given. */
  function go(t: Tab, anchor?: string) {
    if (location.hash !== `#${t}`) location.hash = t;
    setWhere(t);
    if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView?.({ block: "start" }), 0);
    else if (typeof window.scrollTo === "function") {
      try {
        window.scrollTo(0, 0);
      } catch {
        /* a test browser without scrolling */
      }
    }
  }

  /** Back to the start screen (the title, Change unit): no hash. */
  function goStart() {
    if (location.hash) history.pushState(null, "", location.pathname + location.search);
    setWhere("start");
    setConnecting(source === REAL && !conn);
  }

  /** The three ways in. */
  function wayConnect() {
    if (busy) return;
    setSource(REAL);
    setConnecting(true);
    toPanelOnOk.current = true;
    if (!access) void askMidi();
  }
  function wayFirmware() {
    if (busy) return;
    toPanelOnOk.current = false;
    // no Web MIDI here: the install path is tried on a Demo unit that starts on stock firmware
    if (!support.ok) setSource(DEMOS.find((d) => d.stock)?.id ?? source);
    else setSource(REAL);
    go("firmware", "fw-file");
  }
  function wayDemo(id = demoPick) {
    if (busy) return;
    toPanelOnOk.current = false;
    setMidiError(null); // about the real MIDI ports, not this
    const answered = source === id && !!conn && check.phase === "done" && check.result.state === "ok";
    if (source === id && conn) void runCheck(conn);
    else {
      autoCheck.current = true;
      setSource(id);
    }
    // A Demo unit on stock firmware answers nothing, as a real one: it opens where V2.07 is put on.
    if (DEMOS.find((d) => d.id === id)?.stock && !answered) go("firmware", "fw-file");
    else go("panel");
  }

  const demoKind = DEMOS.find((d) => d.id === source);
  const portText = !conn ? (source === REAL ? "no MIDI ports chosen" : "") : conn.kind === "demo" ? `${demoKind?.name.split(":")[0] ?? "Demo unit"}, simulated in this page` : conn.port.label;
  const linkText = source === REAL ? (unplugged ? "unplugged" : conn ? "connected" : "not connected") : "no MIDI port used";
  const checkBlock =
    check.phase !== "idle" && !(check.phase === "done" && check.result.state === "ok") && !checkHidden ? (
      <div class="card checkres" role="status">
        <button class="link close" title="Hide this until the next check" onClick={() => setCheckHidden(true)}>
          hide
        </button>
        <CheckView
          demo={source !== REAL}
          busyWhat={busy ? busyWhat : ""}
          check={check}
          backup={backup}
          goBackup={() => go("backup")}
          goFirmware={() => go("firmware", "fw-file")}
          recheck={() => runCheck()}
          onCable={runCable}
          busy={busy}
        />
      </div>
    ) : null;
  const dot = link === "lost" ? "silent" : fwStep ? "none" : (status?.state ?? "none");
  /** What a tab shows instead of its view on a build this page doesn't know. */
  const unknownCard = (what: string) => (
    <section class="card" role="status">
      <h2>{what}</h2>
      <UnknownBuild status={status} goFirmware={() => go("firmware", "fw-file")} goHelp={() => go("help")} />
    </section>
  );

  const pickers = source === REAL && (
    <>
      {support.ok && !access && <button onClick={askMidi}>Allow MIDI access</button>}
      {access && (
        <>
          <label>
            MIDI in{" "}
            <select value={inId} disabled={busy} aria-label="MIDI in" onChange={(e) => pick("in", (e.target as HTMLSelectElement).value)}>
              {!inId && <option value="">{ports.inputs.length ? "choose…" : "(no inputs)"}</option>}
              {lostIn && <option value={inId}>{chosen.current.inName || inId} (unplugged)</option>}
              {ports.inputs.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            MIDI out{" "}
            <select value={outId} disabled={busy} aria-label="MIDI out" onChange={(e) => pick("out", (e.target as HTMLSelectElement).value)}>
              {!outId && <option value="">{ports.outputs.length ? "choose…" : "(no outputs)"}</option>}
              {lostOut && <option value={outId}>{chosen.current.outName || outId} (unplugged)</option>}
              {ports.outputs.map((p) => (
                <option value={p.id} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </>
  );
  const checkButton = (
    <button class="primary" disabled={!conn || check.phase === "running" || busy} title={busyTitle} onClick={() => runCheck()}>
      Check unit
    </button>
  );

  const notes = (
    <>
      {!support.ok && where !== "start" && <BrowserStop reason={support.reason} />}
      {midiError && source === REAL && <p class="note bad">{midiError}</p>}
      {unplugged && (
        <p class="note bad" role="alert">
          <b>The MIDI port is unplugged</b> ({[lostIn && `in: ${chosen.current.inName || inId}`, lostOut && `out: ${chosen.current.outName || outId}`].filter(Boolean).join(", ")}).
          Everything that was using the unit has stopped. Plug it back in: the page goes back to the same port by
          itself and checks the unit again (it sends only the check until the unit answers as V2.07). It never
          switches to another port: choose one above if you want to.
        </p>
      )}
      <Xr20Note found={found} />
      {dumping && where !== "backup" && (
        <p class="note" role="status">
          <b>A ROM backup is running</b>
          {backupProgress ? `: ${backupProgress}` : ""}. Whatever else uses the unit waits until it is done.{" "}
          <button class="link" onClick={() => go("backup")}>
            Go to the backup
          </button>
        </p>
      )}
    </>
  );

  return (
    <div class="page">
      {where === "start" ? (
        <StartView
          support={support}
          busy={busy}
          busyTitle={busyTitle}
          connecting={connecting}
          source={source}
          demoPick={demoPick}
          setDemoPick={setDemoPick}
          onConnect={wayConnect}
          onFirmware={wayFirmware}
          onDemo={wayDemo}
          onHelp={() => go("help")}
          now={
            conn || busy ? (
              <div class="note now" role="status">
                <span class={`dot ${dot}`} aria-hidden="true" /> <b>Now: {header}</b>
                {build && <> · {build}</>}
                {portText && <> · {portText}</>} · <span class={unplugged ? "bad" : undefined}>{linkText}</span>
                {busy && <> · {busyWhat}</>}{" "}
                <button class="link" onClick={() => go(lastTab.current)}>
                  Back to {tabLabel(lastTab.current)} →
                </button>
              </div>
            ) : null
          }
          connectBox={
            <>
              {midiError && <p class="note bad">{midiError}</p>}
              <div class="row">
                {pickers}
                {checkButton}
              </div>
              {source === REAL && access && !conn && <p class="muted small">Connect the SR-18's MIDI OUT to your interface's IN and its IN to the interface's OUT, choose the two ports, then Check unit. The page sends nothing but the check until the unit answers as V2.07.</p>}
              {conn && !(check.phase === "done" && check.result.state === "ok") && (
                <p class="small">
                  <button class="link" onClick={() => go("panel")}>
                    Go on to the tabs without a check →
                  </button>{" "}
                  <span class="muted">(the unit is sent nothing but the check until it answers as V2.07)</span>
                </p>
              )}
              {check.phase !== "idle" && (
                <CheckView
                  demo={source !== REAL}
                  busyWhat={busy ? busyWhat : ""}
                  check={check}
                  backup={backup}
                  goBackup={() => go("backup")}
                  goFirmware={() => go("firmware", "fw-file")}
                  recheck={() => runCheck()}
                  onCable={runCable}
                  busy={busy}
                  goPanel={() => go("panel")}
                />
              )}
            </>
          }
        />
      ) : (
        <header class="top" ref={headerRef}>
          <div class="brand">
            <h1>
              <button class="link title" title="Back to the start screen" onClick={goStart}>
                SR-18 Librarian
              </button>
            </h1>
          </div>
          <div class="statusline" role="group" aria-label="The unit">
            <span class={`dot ${dot}`} aria-hidden="true" />
            <span class="status" title={status ? monitorText(status) + (found?.ok ? ` · ${found.id.product}` : "") : undefined}>
              {header}
            </span>
            {link === "lost" && <Untested claim="link.watch" />}
            {build && <span class="sl-item build">{build}</span>}
            {known && !lost && status?.state === "ok" && (
              <span class="sl-item" title={`monitor ${status.ver},${status.sig}`}>
                <ProductFacts found={check.phase === "done" ? check.found : undefined} />
              </span>
            )}
            {portText && <span class="sl-item muted">{portText}</span>}
            <span class={`sl-item ${unplugged ? "bad" : "muted"}`}>{linkText}</span>
            {pickers}
            {checkButton}
            <button disabled={busy} title={busyTitle ?? "Choose another unit, or the Demo unit"} onClick={goStart}>
              Change unit
            </button>
          </div>
          {showStrip && <PanelStrip live={panelLive} job={busyJob} open={wholePanel} onToggle={() => setWholePanel((o) => !o)} />}
          <nav class="tabs-bar" aria-label="Sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                class={`tabbtn${where === t.id ? " current" : ""}`}
                aria-current={where === t.id ? "page" : undefined}
                onClick={() => go(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </header>
      )}

      <main>
        {where !== "start" && notes}
        {where !== "start" && checkBlock}

        {where === "panel" && !offered("panel") && unknownCard("Panel")}
        {where === "panel" && offered("panel") && check.phase === "running" && (
          <section class="card" role="status">
            <h2>Panel</h2>
            <p class="busy">Waiting for the check: the Panel reads the unit once it has answered as a build this page knows.</p>
          </section>
        )}
        {where === "panel" && offered("panel") && check.phase !== "running" && (
          <RemotePanelView
            key={panelKey}
            conn={conn}
            busy={busy}
            status={header}
            live={panelLive}
            stores={stores}
          />
        )}
        {showStrip && wholePanel && (
          <WholePanel onClose={() => setWholePanel(false)} holding={() => !!panelLive.ctl?.active()}>
            <RemotePanelView key={panelKey} conn={conn} busy={busy} status={header} live={panelLive} stores={stores} />
          </WholePanel>
        )}
        {where === "sounds" && !offered("sounds") && unknownCard("Sounds")}
        {where === "drumsets" && !offered("drumsets") && unknownCard("Drum Sets")}
        {where === "backup" && !offered("backup") && unknownCard("Backup & restore")}
        {where === "sounds" && offered("sounds") && (
          <LibraryView
            conn={conn}
            stores={stores}
            label={label}
            dumpsChanged={dumpsChanged}
            dumping={busy}
            goRemote={() => go("panel")}
            goBackup={() => go("backup")}
          />
        )}
        {((where === "drumsets" && offered("drumsets")) || writing) && (
          <div hidden={where !== "drumsets"}>
            <BanksView
              conn={conn}
              stores={stores}
              label={label}
              dumpsChanged={dumpsChanged}
              captured={captured}
              onCaptured={keepCapture}
              onRunning={setWriting}
              goBackup={() => go("backup")}
              goRecovery={(sector) => {
                if (sector !== undefined) setRecoverySector(sector);
                go("firmware", "recovery");
              }}
              goRestore={() => go("backup", "restore")}
            />
          </div>
        )}
        {/* Kept alive (hidden) while a job runs, so looking at another tab does not stop it. */}
        {((where === "backup" && offered("backup")) || dumping) && (
          <div hidden={where !== "backup"} id="rom-backup">
            <BackupView
              conn={conn}
              goRemote={() => go("panel")}
              stores={stores}
              label={label}
              setLabel={setRealLabel}
              onChanged={() => setDumpsChanged((n) => n + 1)}
              onRunning={setDumping}
              onProgress={setBackupProgress}
              goBanks={() => go("drumsets")}
            />
          </div>
        )}
        {where === "backup" && offered("backup") && conn && (
          <div id="usermem">
            <CaptureCard conn={conn} onCaptured={keepCapture} />
          </div>
        )}
        {((where === "backup" && offered("backup")) || restoring) && (
          <div hidden={where !== "backup"} id="restore">
            <RestoreView
              conn={conn}
              stores={stores}
              label={label}
              dumpsChanged={dumpsChanged}
              captured={captured}
              onRunning={setRestoring}
              goBackup={() => go("backup", "rom-backup")}
              goRecovery={() => go("firmware", "recovery")}
            />
          </div>
        )}
        {(where === "firmware" || flashing) && (
          <div hidden={where !== "firmware"}>
            <FirmwareView
              conn={conn}
              demoSpeed={demoSpeed}
              stores={stores}
              label={label}
              found={found}
              onRunning={setFlashing}
              onChecked={adopt}
              goRestore={() => go("backup", "restore")}
              goBackup={() => go("backup")}
            />
          </div>
        )}
        {(where === "firmware" || recovering) && (
          <div hidden={where !== "firmware"} id="recovery">
            <RecoveryView
              conn={conn}
              stores={stores}
              label={label}
              demoSpeed={demoSpeed}
              onRunning={setRecovering}
              sector={recoverySector}
              goBackup={() => go("backup")}
            />
          </div>
        )}
        {where === "log" && <MidiLogView firmware={firmwareText(status, found, conn, unplugged)} />}
        {where === "help" && <HelpView report={reportUrl(PAGE, firmwareText(status, found, conn, unplugged))} goDemo={() => wayDemo(DEMOS[0]?.id ?? source)} go={go} />}
      </main>

      <footer>
        <a class="report" href={reportUrl(PAGE, firmwareText(status, found, conn, unplugged))} target="_blank" rel="noopener noreferrer">
          Report a bug
        </a>{" "}
        · Source code: <a href={LINKS.firmware}>the firmware</a>, <a href={LINKS.source}>this page</a> ·{" "}
        <a href={LINKS.findings}>how the SR-18 works</a>
        <br />
        by <a href={LINKS.me}>Jonno Downes</a> · built on <a href={LINKS.jtxRemote}>jtx-remote</a> ·{" "}
        <button class="link" onClick={() => go("help")}>
          help and credits
        </button>
        <br />
        No Alesis bytes are shipped with this page; your files stay in your browser. Not made or endorsed by Alesis.
      </footer>
    </div>
  );
}

/** The start screen: what the page makes of an SR-18, and the three ways in (the demo first without Web MIDI). */
function StartView(props: {
  support: ReturnType<typeof midiSupport>;
  busy: boolean;
  busyTitle?: string;
  connecting: boolean;
  source: string;
  demoPick: string;
  setDemoPick: (id: string) => void;
  onConnect: () => void;
  onFirmware: () => void;
  onDemo: (id?: string) => void;
  onHelp: () => void;
  /** The unit chosen now (or the job running), with the way back to the tabs; null before one is chosen. */
  now: preact.ComponentChildren;
  connectBox: preact.ComponentChildren;
}) {
  const { support } = props;
  const connect = (
    <section class="way" key="connect">
      <h2>Your SR-18 with V2.07</h2>
      <p class="muted">Its panel live in the browser, its factory sounds backed up and browsed, your own samples on its pads.</p>
      {!(props.connecting && props.source === REAL) ? (
        <button class="primary big" disabled={!support.ok || props.busy} title={props.busyTitle ?? (!support.ok ? "This browser has no Web MIDI" : undefined)} onClick={props.onConnect}>
          Connect
        </button>
      ) : (
        <div class="connect-box">{props.connectBox}</div>
      )}
    </section>
  );
  const stock = (
    <section class="way" key="stock">
      <h2>Still on stock firmware</h2>
      <p class="muted">
        V1.01 or V1.02 answers nothing over MIDI. The page builds V2.07 from Alesis' own 1.02 update file, in your
        browser, and sends it to the unit. <Untested claim="firmware.install-browser" />
      </p>
      <button class="primary big" disabled={props.busy} title={props.busyTitle} onClick={props.onFirmware}>
        Put V2.07 on it
      </button>
      {!support.ok && <p class="muted small">No Web MIDI here: the steps are shown with a Demo unit that starts on stock firmware.</p>}
    </section>
  );
  const demo = (
    <section class="way" key="demo">
      <h2>No unit here</h2>
      <p class="muted">A simulated SR-18 in this page: every part of the page works with it, and nothing is sent to any MIDI port.</p>
      <button class="primary big" disabled={props.busy} title={props.busyTitle} onClick={() => props.onDemo(DEMOS[0]?.id)}>
        Try the demo unit
      </button>
      <details class="more">
        <summary>Other Demo units</summary>
        <div class="row">
          <label>
            Demo unit{" "}
            <select aria-label="Demo unit" value={props.demoPick} disabled={props.busy} onChange={(e) => props.setDemoPick((e.target as HTMLSelectElement).value)}>
              {DEMOS.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <button disabled={props.busy} onClick={() => props.onDemo(props.demoPick)}>
            Try this one
          </button>
        </div>
      </details>
    </section>
  );
  return (
    <section class="start">
      <h1>SR-18 Librarian</h1>
      <p class="lede">
        This page turns an Alesis SR-18 drum machine on the V2.07 firmware into one you can drive from the browser:
        its panel live on screen, its 32 MB of factory sounds backed up and browsed, and your own samples on its pads.
      </p>
      {props.now}
      {!support.ok && <BrowserStop reason={support.reason} />}
      <div class="ways">{support.ok ? [connect, stock, demo] : [demo, connect, stock]}</div>
      <p class="muted small">
        Not sure which firmware it has? Switch the SR-18 off, then hold SYSTEM SETUP while switching it on: the screen
        shows VERSION V1.02 (stock) or V2.07.{" "}
        <button class="link" onClick={props.onHelp}>
          Help
        </button>
      </p>
    </section>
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
      site permission<IfUntested claim="midi.permission">: <Untested claim="midi.permission" /></IfUntested>.)
    </div>
  );
}

function backupText(b: DumpStatus | null): string {
  if (!b || (!b.bytes && !b.sums)) return "none in this browser";
  if (b.done === 32) return b.sums ? "complete, with SHA256SUMS" : "all 32 banks, no SHA256SUMS";
  return `${b.done} of 32 banks so far`;
}

function CheckView({
  demo,
  busyWhat,
  check,
  backup,
  goBackup,
  goFirmware,
  recheck,
  onCable,
  busy,
  goPanel,
}: {
  demo: boolean;
  busyWhat: string;
  check: Check;
  backup: DumpStatus | null;
  goBackup: () => void;
  goFirmware: () => void;
  recheck: () => void;
  /** The cable test, on the silent-unit card: sent only when pressed. */
  onCable: () => void;
  busy: boolean;
  /** Offered once it answers (the start screen's Connect). */
  goPanel?: () => void;
}) {
  if (check.phase === "idle") {
    if (busyWhat) return <p class="muted">Check unit waits: {busyWhat}.</p>;
    if (demo) return <p>A Demo unit is chosen: press Check unit to see what it answers.</p>;
    return <p>Connect the SR-18's MIDI IN and OUT to your interface, choose the ports, then Check unit.</p>;
  }
  if (check.phase === "running") return <p class="busy">Asking the unit… (try {check.attempt} of {TRIES})</p>;
  if (check.phase === "failed") return <p class="bad">The check stopped: {check.message}</p>;
  const r = check.result;
  if (r.state === "ok" && !buildOf(r)) {
    return (
      <div>
        <p class="warn">! Something on {check.port} answers our firmware's check, but as a build this page doesn't know.</p>
        <UnknownBuild status={r} goFirmware={goFirmware} />
        <div class="row">
          <button disabled={busy} onClick={recheck}>
            Check again
          </button>
        </div>
      </div>
    );
  }
  if (r.state === "ok") {
    return (
      <div>
        <p class="ok">
          ✓ The {check.found?.ok && check.found.id.key === "xr20" ? "XR20" : "SR-18"} answers on {check.port}: it runs
          V2.07.
        </p>
        <dl class="facts">
          <dt>Product</dt>
          <dd>
            <ProductFacts found={check.found} />
          </dd>
          <dt>Firmware</dt>
          <dd title={`monitor ${r.ver},${r.sig}`}>{buildOf(r)?.name} ✓</dd>
          <dt>ROM backup</dt>
          <dd>
            {backupText(backup)}{" "}
            {!(backup?.done === 32 && backup.sums) && (
              <button class="link" onClick={goBackup}>
                make one in Backup &amp; restore →
              </button>
            )}
          </dd>
        </dl>
        {goPanel && (
          <div class="row">
            <button class="primary" onClick={goPanel}>
              Open the Panel →
            </button>
          </div>
        )}
      </div>
    );
  }
  if (r.state === "error") {
    return (
      <div>
        <p class="warn" title={r.op === null ? undefined : `refused op ${r.op}`}>
          ! Something on {check.port} runs V2.07, but it answered the check with an error.
        </p>
        <p>
          It is most likely an SR-18 on V2.07 in a state it can't answer from. Switch it off and on, then check again.
          If it stays this way, the reply may be coming from another device on the same port.
        </p>
        <div class="row">
          <button disabled={busy} onClick={recheck}>
            Check again
          </button>
        </div>
      </div>
    );
  }
  const cableOk = typeof check.cable === "object" && "verdict" in check.cable && check.cable.verdict === "one";
  return (
    <div>
      <p class="plain-text">
        <b>No answer within 0.5 s</b> (tried {check.tries} time{check.tries === 1 ? "" : "s"}).
      </p>
      {cableOk ? (
        <p>
          <b>The cable is OK, so the unit runs stock firmware</b> (V1.01 or V1.02 answer nothing over MIDI). That is
          normal for an SR-18 that hasn't been updated:{" "}
          <button class="link" onClick={goFirmware}>
            put V2.07 on it in Firmware →
          </button>
        </p>
      ) : (
        <p>
          That is normal for an SR-18 on stock firmware (V1.01 or V1.02 answer nothing over MIDI). If it already runs
          V2.07, the cable or the ports are wrong.
        </p>
      )}
      <CableView cable={check.cable} />
      {check.cable !== "running" && (
        <div class="row">
          <button disabled={busy} title={busy ? `Not now: ${busyWhat}.` : undefined} onClick={onCable}>
            {check.cable ? "Test the cable again" : "Test the cable"}
          </button>
          <span class="muted small">
            Sends one message that no device acts on (a SysEx under the ID kept for non-commercial use) and counts how
            often it comes back: with the SR-18's MIDI THRU on, it comes back once if both cables reach it. Sent only
            when you press this.
          </span>
        </div>
      )}
      <p>
        To see the version: switch the SR-18 off, then hold SYSTEM SETUP while switching it on. The screen shows
        VERSION V1.02 (stock) or V2.07, then SOUNDROM.
      </p>
      <div class="row">
        <button onClick={goFirmware}>It says V1.0x → Firmware</button>
        <button disabled={busy} onClick={recheck}>
          It says V2.07 → check again
        </button>
      </div>
    </div>
  );
}

function ProductFacts({ found }: { found?: Found }) {
  if (!found) return <>not read</>;
  if (!found.ok) return <span class="warn">couldn't read the product byte: {found.message}</span>;
  const { id } = found;
  return (
    <>
      {productText(found)}
      {id.key === "xr20" && (
        <>
          {" "}
          <Untested claim="xr20" />
        </>
      )}{" "}
      <span class="muted small" title={`product byte ${id.byte}; the reply carried the ${id.header ? HEADER_NAMES[id.header] : "?"} header`}>
        ⓘ
      </span>
      {id.key === null && (
        <span class="warn small">
          {" "}
          — neither 0 (SR-18) nor 1 (XR20); the firmware treats any non-zero value as an XR20.
        </span>
      )}
      {id.warning && <span class="warn small"> ! {id.warning}.</span>}
    </>
  );
}

function CableView({ cable }: { cable?: CableResult | "running" | { failed: string } }) {
  if (!cable) return null;
  if (cable === "running") return <p class="busy">Cable test: sending one SysEx…</p>;
  if ("failed" in cable) return <p class="bad">The cable test stopped: {cable.failed}</p>;
  const n = cable.echoes;
  const verdict =
    cable.verdict === "one"
      ? `It came back ${n} time ✓: the SR-18's MIDI THRU is on and the cables reach it both ways, with no loop.`
      : cable.verdict === "loop"
        ? `✗ It came back ${n} times: a MIDI loop. Check for THRU on the SR-18 and a software or interface THRU routing the same port back.`
        : "No echo. With MIDI THRU off on the SR-18 that is expected and tells nothing; with it on, a cable is missing or in the wrong socket (SR-18 OUT to interface IN, interface OUT to SR-18 IN).";
  return (
    <p>
      Cable test <Untested claim="cable.thru-test" />: the page sent one message that the SR-18 echoes back when its MIDI THRU is on. {verdict}
    </p>
  );
}

/**
 * A unit that answers our firmware's check with a version and signature not in the table of known builds
 * (KNOWN_BUILDS in connection.ts): the page says so, and doesn't guess what it can do.
 */
function UnknownBuild({ status, goFirmware, goHelp }: { status: PingState | null; goFirmware: () => void; goHelp?: () => void }) {
  const what = status?.state === "ok" ? ` It answered monitor version ${status.ver}, signature ${status.sig}.` : "";
  return (
    <>
      <p>
        This unit runs a firmware build this page doesn't know, so the page doesn't guess what it can do.{what} The
        page knows only V2.07's answer.
      </p>
      <p>
        So it won't read the panel, back up or write the sound ROM, write Drum Sets or restore anything on it, and it
        sends it nothing but the check. Still offered: the Firmware tab, to put V2.07 on it (or go back to stock 1.02)
        through the unit's own update mode, the MIDI log and Help.
      </p>
      <div class="row">
        <button onClick={goFirmware}>Firmware →</button>
        {goHelp && <button onClick={goHelp}>Help →</button>}
      </div>
    </>
  );
}
