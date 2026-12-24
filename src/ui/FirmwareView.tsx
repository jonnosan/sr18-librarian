/**
 * Step 2: V2.07 from the user's own stock 1.02 update file, built in this browser and checked by SHA-256, then
 * sent to the unit in Download Ready; afterwards the monitor is pinged for up to 60 s. The same screen sends the
 * user's stock 1.02 file to go back, once the sound ROM has been checked factory (`StockCheck`): stock 1.02 has no
 * monitor, so the sound ROM can't be put back after it. Nothing is uploaded: the file is read with FileReader and stays in the tab.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { waitForMonitor, type PingState } from "../core/monitor";
import { updateGaps } from "../loader/download";
import {
  DEMO_STOCK_NAME,
  buildFor,
  demoStockFile,
  identifyFile,
  refuseToSend,
  type FirmwareFile,
} from "../loader/firmware";
import { sha256Hex } from "../rom/sums";
import { buildOf, type Connection } from "./connection";
import { download } from "./download";
import { UnitLock } from "./guards";
import { DemoScreen, LoaderSend, type SendOutcome } from "./LoaderSend";
import type { Stores } from "../rom/dumpstore";
import { StockCheck, type StockGate } from "./StockCheck";
import { XR20_FIRMWARE, Xr20Lead, isXr20, type Found } from "./product";
import { Untested } from "./Untested";

type Target = { what: "V2.07" | "stock 1.02"; bytes: Uint8Array; name: string };

type Stage =
  | { s: "choose" }
  | { s: "ready"; target: Target }
  | { s: "sent"; target: Target }
  | { s: "stopped"; target: Target; message: string };

type Check = { c: "idle" } | { c: "running"; leftMs: number; tries: number } | { c: "done"; result: PingState };

/**
 * The stock 1.02 file chosen last on this page, so moving to another tab and back doesn't ask for it again. Kept in
 * this page's memory only (never in the browser's storage): a reload forgets it. The Demo unit's made-up stock file
 * comes back only for a Demo unit.
 */
let lastStock: { name: string; bytes: Uint8Array; demo: boolean } | null = null;

/** Forget the remembered stock file (the tests start each page without one). */
export function forgetStockFile(): void {
  lastStock = null;
}

function short(sha: string): string {
  return sha.slice(0, 8) + "…";
}

function readFile(f: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error ?? new Error("could not read the file"));
    r.readAsArrayBuffer(f);
  });
}

function kindText(f: FirmwareFile): string {
  switch (f.kind) {
    case "stock":
      return "Alesis 1.02 ✓";
    case "v207":
      return "V2.07 already ✓";
    case "demo-stock":
      return "the Demo unit's made-up stock 1.02 (demo only)";
    case "demo-v207":
      return "the Demo unit's made-up V2.07 (demo only)";
    default:
      return "neither Alesis' stock 1.02 nor V2.07 ✗";
  }
}

export function FirmwareView(props: {
  conn: Connection | null;
  demoSpeed: number;
  /** Where this unit's ROM backup is kept: the stock check compares with it when the unit's sound ROM isn't V1.06d. */
  stores: Stores;
  label: string;
  /** What step 1 found (an Akai XR20 gets notes here, never a refusal). */
  found?: Found | null;
  onRunning?: (on: boolean) => void;
  goCheck?: () => void;
  goRestore?: () => void;
  /** Step 3, offered once V2.07 answers. */
  goBackup?: () => void;
  /** The check after a send: the header shows what it found. */
  onChecked?: (result: PingState) => void;
}) {
  const { conn } = props;
  const demo = conn?.kind === "demo";
  /** What the user came to do: the screen shows only that path. */
  const [goal, setGoal] = useState<"update" | "revert">("update");
  const [file, setFile] = useState<FirmwareFile | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [built, setBuilt] = useState<{ bytes: Uint8Array; sha: string } | null>(null);
  const [buildNote, setBuildNote] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ s: "choose" });
  const [check, setCheck] = useState<Check>({ c: "idle" });
  const [sending, setSending] = useState(false);
  const [stockGate, setStockGate] = useState<StockGate>({ ok: false });
  const [checkingRom, setCheckingRom] = useState(false);
  const lock = useRef(new UnitLock());
  const input = useRef<HTMLInputElement>(null);
  const checkAbort = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      checkAbort.current?.abort();
      lock.current.release();
    },
    [],
  );

  // The stock file chosen earlier on this page (another visit to this tab): taken again, as if chosen now.
  useEffect(() => {
    const m = lastStock;
    if (m && !file && (!m.demo || demo)) void take(m.name, m.bytes);
  }, []);

  // From "put it in Download Ready" until the stream and the check are over, nothing else on the page may talk to
  // the unit (the header's Check unit, the unit and port choices) and this view stays mounted.
  const holding = stage.s === "ready" || stage.s === "stopped" || sending || check.c === "running" || checkingRom;
  useEffect(() => {
    props.onRunning?.(holding);
  }, [holding]);
  useEffect(() => () => props.onRunning?.(false), []);

  useEffect(() => {
    if (stage.s === "choose") lock.current.release();
  }, [stage.s]);

  // A different unit: start over (and let the unit go).
  useEffect(() => {
    setStage({ s: "choose" });
    setCheck({ c: "idle" });
    checkAbort.current?.abort();
    lock.current.release();
  }, [conn]);

  // What a loaded file may be used for on this unit; refusals are worded here.
  const refusal =
    file && conn
      ? file.kind === "other"
        ? `${file.name} is neither Alesis' stock 1.02 update nor V2.07 (SHA-256 ${short(file.sha)}). Use Alesis' own ld32-app-1.02.syx. Refused.`
        : !demo && (file.kind === "demo-stock" || file.kind === "demo-v207")
          ? "This is the page's made-up demo firmware, for the Demo unit only. It is not Alesis' firmware: a real SR-18 flashed with it would not start. Refused."
          : null
      : null;

  // Another goal: a finished send (and its check) belongs to the old one, so start the send steps over.
  function chooseGoal(g: "update" | "revert") {
    setGoal(g);
    checkAbort.current?.abort();
    setStage({ s: "choose" });
    setCheck({ c: "idle" });
    // a passed sound-ROM check belongs to the revert step it was made in: leaving the step drops it and the unit's lock
    // (nothing runs now: the radios are disabled while anything holds the unit)
    setStockGate({ ok: false });
    lock.current.release();
  }

  async function take(name: string, bytes: Uint8Array) {
    lock.current.release();
    setFileNote(null);
    setBuilt(null);
    setBuildNote(null);
    setStage({ s: "choose" });
    setCheck({ c: "idle" });
    const f = await identifyFile(name, bytes);
    setFile(f);
    if (f.kind === "stock" || f.kind === "demo-stock") lastStock = { name, bytes, demo: f.kind === "demo-stock" };
    if (f.kind === "stock" || f.kind === "demo-stock") {
      try {
        const out = await buildFor(f);
        setBuilt({ bytes: out, sha: await sha256Hex(out) });
      } catch (e) {
        setBuildNote(e instanceof Error ? e.message : String(e));
      }
    }
  }

  async function pick(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      await take(f.name, await readFile(f));
    } catch (err) {
      setFileNote(`Could not read ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  const v207: Uint8Array | null = built?.bytes ?? (file && (file.kind === "v207" || file.kind === "demo-v207") ? file.bytes : null);
  const stock: Uint8Array | null = file && (file.kind === "stock" || file.kind === "demo-stock") ? file.bytes : null;

  async function ready(what: Target["what"]) {
    const bytes = what === "V2.07" ? v207 : stock;
    if (!bytes || !conn) return;
    // Stock only after the sound-ROM check (or its override): after stock 1.02 the sound ROM can't be put back. No
    // exception for a stopped send: LoaderSend resends a stopped stream itself, without coming through here.
    if (what === "stock 1.02" && !stockGate.ok) return;
    // ...and only while the unit has been held since that check: once let go (a new file chosen, a send stopped and
    // left), another tab or step may have written the sound ROM meanwhile.
    if (what === "stock 1.02" && !lock.current.held) {
      setFileNote("The check above no longer counts: the page let go of the unit since. Check the sound ROM again.");
      return;
    }
    const why = await refuseToSend(bytes, demo);
    if (why) {
      setFileNote(why);
      return;
    }
    // Held from here (the unit is about to leave its app for the boot loader) until the check after the stream.
    if (!(await lock.current.take())) {
      setFileNote(
        "Something else is using the unit: a backup or a read on this page, or another tab of it. Let it finish (or close that tab) first.",
      );
      return;
    }
    setFileNote(null);
    setCheck({ c: "idle" });
    setStage({ s: "ready", target: { what, bytes, name: file?.name ?? "" } });
  }

  function sentOutcome(target: Target, o: SendOutcome) {
    // The lock stays held: after a stop the unit is still in (or goes back to) Download Ready for a resend; after
    // a whole stream the check comes next. "Not now", the check, a new file or another unit let it go.
    if (o.ok) {
      setStage({ s: "sent", target });
    } else {
      setStage({
        s: "stopped",
        target,
        message: `${o.message} after ${o.sent.toLocaleString("en")} of ${o.total.toLocaleString("en")} messages. The unit holds part of the update and will not start properly until it gets a whole one: power-cycle it, enter Download Ready again (hold REC) and send again. The boot loader itself is never written, so this is safe.`,
      });
    }
  }

  async function checkUnit() {
    if (!conn) return;
    const ctl = new AbortController();
    checkAbort.current = ctl;
    let tries = 0;
    setCheck({ c: "running", leftMs: 60_000, tries });
    try {
      const result = await waitForMonitor(conn.unit, {
        signal: ctl.signal,
        onTry: (_s, leftMs) => setCheck({ c: "running", leftMs, tries: ++tries }),
      });
      setCheck({ c: "done", result });
      props.onChecked?.(result);
    } catch {
      setCheck({ c: "idle" });
    } finally {
      lock.current.release();
    }
  }

  const sendingNow = sending;
  const lockedOut = sendingNow;

  return (
    <section class="card">
      <h2>Firmware</h2>
      <p>
        V2.07 is Alesis' 1.02 firmware with our SysEx memory monitor added: everything else on this page needs it.
        This page builds it from <b>your own copy</b> of Alesis' 1.02 update file, here in the browser, and checks every
        byte by SHA-256. Nothing is uploaded.
      </p>
      <fieldset class="choice" id="fw-goal">
        <legend>What do you want to do?</legend>
        <label>
          <input
            type="radio"
            name="fw-goal"
            checked={goal === "update"}
            disabled={holding}
            onChange={() => chooseGoal("update")}
          />{" "}
          Update the unit to V2.07
        </label>
        <label>
          <input
            type="radio"
            name="fw-goal"
            checked={goal === "revert"}
            disabled={holding}
            onChange={() => chooseGoal("revert")}
          />{" "}
          Go back to stock 1.02 <Untested claim="firmware.revert" />
        </label>
      </fieldset>

      <h3 id="fw-file">1. Your stock update file</h3>
      <p class="muted">
        Alesis' ld32-app-1.02.syx (in the SR-18 1.02 update zip from Alesis).
      </p>
      {isXr20(props.found ?? null) && (
        <p class="note xr20">
          <Xr20Lead /> {XR20_FIRMWARE}
        </p>
      )}
      <div class="row">
        <input ref={input} type="file" accept=".syx,application/octet-stream" disabled={lockedOut} onChange={pick} aria-label="Choose the update file" />
        {demo && (
          <button disabled={lockedOut} onClick={() => take(DEMO_STOCK_NAME, demoStockFile())}>
            Demo: use the Demo unit's made-up stock file
          </button>
        )}
      </div>
      {demo && (
        <p class="muted small">
          The Demo unit's stock file is made in code from a rule (no Alesis bytes). It is for the Demo unit only: a real
          unit refuses it by its SHA-256.
        </p>
      )}
      {fileNote && <p class="bad">{fileNote}</p>}
      {file && (
        <p class={refusal ? "bad" : "ok"}>
          {refusal ? "✗" : "✓"} {file.name} · SHA-256 <span class="mono">{short(file.sha)}</span> = {kindText(file)}
        </p>
      )}
      {refusal && <p>{refusal}</p>}

      {file && !refusal && goal === "update" && (
        <>
          <h3>2. Build V2.07 (in this browser; nothing is uploaded)</h3>
          {(file.kind === "v207" || file.kind === "demo-v207") && (
            <p>This file is V2.07 already: nothing to build. It can be sent as it is.</p>
          )}
          {buildNote && <p class="bad">✗ Not built: {buildNote}</p>}
          {built && (
            <div class="row">
              <span class="ok">
                ✓ 4 edits applied · result SHA-256 <span class="mono">{short(built.sha)}</span> ={" "}
                {file.kind === "demo-stock" ? "the demo V2.07" : "V2.07"} ✓
              </span>
              <button onClick={() => download(file.kind === "demo-stock" ? "demo-unit-v2.07.syx" : "sr18-v2.07.syx", built.bytes)}>
                Download V2.07 .syx
              </button>
            </div>
          )}
        </>
      )}

      {file && !refusal && goal === "update" && v207 && stage.s === "choose" && conn && (
        <div class="row">
          <button class="primary" onClick={() => ready("V2.07")}>
            Send V2.07 to the unit
          </button>
        </div>
      )}
      {!conn && file && <p class="muted">Choose a unit above to send it.</p>}

      {conn && (stage.s === "ready" || stage.s === "stopped") && (
        <>
          <h3>3. Put the unit in Download Ready</h3>
          {stage.s === "stopped" && <p class="warn">{stage.message}</p>}
          <LoaderSend
            conn={conn}
            syx={stage.target.bytes}
            kind="update"
            what={stage.target.what}
            waits={updateGaps(stage.target.bytes)}
            lock={lock.current}
            demoSpeed={props.demoSpeed}
            onRunning={setSending}
            onDone={(o) => sentOutcome(stage.target, o)}
          />
          {!sendingNow && (
            <button
              class="link"
              onClick={() => {
                lock.current.release();
                setStage({ s: "choose" });
              }}
            >
              Not now
            </button>
          )}
        </>
      )}

      {conn && stage.s === "sent" && (
        <>
          <h3>3. Put the unit in Download Ready</h3>
          <p>
            Sent {stage.target.what}. The unit only takes it if it was in Download Ready (its screen counted up while the
            page sent): the check below tells.
          </p>
          <h3>4. Check the update took</h3>
          <p>Power-cycle the unit (switch it off and on, without holding anything), then check.</p>
          {demo && (
            <div class="row">
              <button onClick={() => conn.sim?.powerCycle()}>Demo: power-cycle the unit</button>
              <DemoScreen conn={conn} />
            </div>
          )}
          <div class="row">
            <button class="primary" disabled={check.c === "running"} onClick={checkUnit}>
              Check the update took
            </button>
            <span class="muted">
              {stage.target.what === "V2.07" ? "(retries for 60 s)" : "(listens for the V2.07 monitor for 60 s: stock 1.02 answers nothing)"}
            </span>
          </div>
          <CheckResult check={check} want={stage.target.what} goBackup={props.goBackup} />
          {stage.target.what !== "V2.07" && (
            <p>
              Stock 1.02 answers nothing over MIDI, so silence is all this check can show. To see the version, hold
              SYSTEM SETUP while switching the unit on: the screen shows VERSION V1.02.
            </p>
          )}
        </>
      )}

      {goal === "revert" && file && !refusal && !stock && (
        <p>Going back needs Alesis' own stock 1.02 file (ld32-app-1.02.syx), not V2.07: choose that file above.</p>
      )}
      {goal === "revert" && file && !refusal && stock && conn && stage.s !== "ready" && !sendingNow && !(stage.s === "sent" && stage.target.what === "stock 1.02") && (
        <>
          <StockCheck
            conn={conn}
            stores={props.stores}
            label={props.label}
            found={props.found ?? null}
            onGate={setStockGate}
            onRunning={setCheckingRom}
            goRestore={props.goRestore}
            lock={lock.current}
          />
          <div class="row">
            <button class={stockGate.ok ? "primary" : ""} disabled={!stockGate.ok || checkingRom} onClick={() => ready("stock 1.02")}>
              Send stock 1.02
            </button>
            <span class="muted small">
              {stockGate.ok
                ? stockGate.how === "factory"
                  ? "your own file, as it is"
                  : "your own file, as it is: without a passed check"
                : "after the check above"}
            </span>
          </div>
          {fileNote && <p class="bad">{fileNote}</p>}
        </>
      )}

    </section>
  );
}

function CheckResult({ check, want, goBackup }: { check: Check; want: Target["what"]; goBackup?: () => void }) {
  if (check.c === "idle") return null;
  if (check.c === "running") {
    return (
      <p class="busy">
        Asking the unit every 3 s… {check.tries ? `${check.tries} ${check.tries === 1 ? "try" : "tries"} so far, ` : ""}
        {Math.ceil(check.leftMs / 1000)} s left
      </p>
    );
  }
  const r = check.result;
  if (want !== "V2.07") {
    if (r.state === "silent") {
      return <p class="ok">✓ No V2.07 monitor answered in 60 s, as on stock 1.02. Confirm with SYSTEM SETUP at power-on.</p>;
    }
    return (
      <p class="bad">
        ✗ {r.state === "ok" && buildOf(r) ? "The V2.07 monitor" : "A monitor"} still answers: the unit did not take stock 1.02. Was it in Download Ready? Switch it off,
        hold REC while switching it on until the screen says "Download Ready", and send again.
      </p>
    );
  }
  if (r.state === "ok" && !buildOf(r)) {
    return (
      <p class="bad">
        ✗ The unit answers, but as a build this page doesn't know (monitor {r.ver},{r.sig}), not V2.07. Hold SYSTEM SETUP
        while switching it on to see its version.
      </p>
    );
  }
  if (r.state === "ok") {
    return (
      <div>
        <p class="ok" title={`monitor ${r.ver},${r.sig}`}>✓ The unit runs V2.07.</p>
        <p>
          To see it on the unit: switch it off, then hold SYSTEM SETUP while switching it on. The screen should say
          VERSION V2.07. (If the unit's screen never counted up while the page was sending, it was not in Download
          Ready and already ran V2.07: the send did nothing, and nothing was changed.)
        </p>
        {goBackup && (
          <p>
            Next:{" "}
            <button class="link" onClick={goBackup}>
              ROM backup in Backup & restore →
            </button>
          </p>
        )}
      </div>
    );
  }
  if (r.state === "error") {
    return (
      <p class="warn">
        ! The V2.07 monitor answers the ping with an error{r.op === null ? "" : ` (op ${r.op})`}: power-cycle the unit
        and check again.
      </p>
    );
  }
  return (
    <p class="bad">
      ✗ No answer from the V2.07 monitor in 60 s. Is the unit on V2.07, and on these ports? Hold SYSTEM SETUP at
      power-on to see its version; if it is not V2.07, enter Download Ready and send again.
    </p>
  );
}
