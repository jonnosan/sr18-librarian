/**
 * Step 2: V2.07 from the user's own stock 1.02 update file, built in this browser and checked by SHA-256, then
 * sent to the unit in Download Ready; afterwards the monitor is pinged for up to 60 s. The same screen sends the
 * user's stock 1.02 file to go back, once the sound ROM has been checked factory (`StockCheck`): stock 1.02 has no
 * monitor, so the sound ROM can't be put back after it. Nothing is uploaded: the file is read with FileReader and stays in the tab.
 *
 * For an owner doing it once (web-editor B1 to B8): each way starts with "Is this for me?"; step 0 saves the user
 * memory (the SEND OUT MIDI capture) or is skipped by the owner's word, since what a firmware send does to it has not
 * been checked (claim `firmware.user-memory`); a send lights only after step 0 and the risks box are done. Step 4 says
 * what each screen means when nothing answers, and once V2.07 answers checks that every byte of the app landed: the v2
 * stub (RAM only) hashes the app's flash on the unit 128 KB at a time against the V2.07 image sent (`verifyApp`; the
 * boot loader can skip a block after misjudging an erase, leaving 0xFF). Step 5 is the first use.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { dumpSyx, type CapturedDump } from "../core/capture";
import { waitForMonitor, type PingState } from "../core/monitor";
import { updateGaps } from "../loader/download";
import {
  DEMO_STOCK_NAME,
  buildFor,
  demoStockFile,
  identifyFile,
  refuseToSend,
  updateImage,
  type FirmwareFile,
} from "../loader/firmware";
import { V2, verifyApp, type AppPiece } from "../write/stub";
import { sha256Hex } from "../rom/sums";
import { buildOf, type Connection } from "./connection";
import { CaptureCard, captureName } from "./CaptureCard";
import { Ext, FW_LINKS, FirmwareTrouble, RevertForMe, RisksBox, UpdateForMe } from "./FirmwareGuide";
import { download } from "./download";
import { UnitLock } from "./guards";
import { DemoScreen, LoaderSend, type SendOutcome } from "./LoaderSend";
import type { Stores } from "../rom/dumpstore";
import { StockCheck, type StockGate } from "./StockCheck";
import { XR20_FIRMWARE, Xr20Lead, isXr20, type Found } from "./product";
import { Untested } from "./Untested";

type Target = { what: "V2.07" | "stock 1.02"; bytes: Uint8Array; name: string; built: boolean };

type Stage =
  | { s: "choose" }
  | { s: "ready"; target: Target }
  | { s: "sent"; target: Target }
  | { s: "stopped"; target: Target; message: string };

/** The check after a V2.07 send that every byte of the app landed (none after stock 1.02: it has no monitor). */
export type Verify =
  | { v: "running" }
  | { v: "done"; bad: AppPiece[]; bytes: number; built: boolean }
  | { v: "error"; message: string };

type Check =
  | { c: "idle" }
  | { c: "running"; leftMs: number; tries: number }
  | { c: "done"; result: PingState; verify?: Verify };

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
  /** Step 5, offered once V2.07 answers: the ROM backup before any sample work. */
  goBackup?: () => void;
  /** Step 5's first use: the Panel tab (without it, the page's own address for the tab). */
  goPanel?: () => void;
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
  /** The risks box, ticked for the way chosen (each way has its own). */
  const [risksOk, setRisksOk] = useState(false);
  /** Step 0: the user memory saved (a whole capture), or the owner's word that there is nothing to keep. */
  const [saved, setSaved] = useState<"no" | "saving" | "saved" | "not-kept" | "downloaded" | "skipped">("no");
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

  // A different unit: start over (and let the unit go). Step 0 and the risks box belong to the unit they were done for.
  useEffect(() => {
    setRisksOk(false);
    setSaved("no");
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
    setRisksOk(false);
    setSaved("no"); // step 0 belongs to the send it was made for: a new goal asks again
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
    // Only after step 0 (saved or skipped) and the risks box: the buttons are dimmed until then.
    if (!risksOk || !stepZeroDone) return;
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
    setStage({ s: "ready", target: { what, bytes, name: file?.name ?? "", built: what === "V2.07" && built !== null } });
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
    if (!conn || stage.s !== "sent") return;
    const target = stage.target;
    const ctl = new AbortController();
    checkAbort.current = ctl;
    let tries = 0;
    setCheck({ c: "running", leftMs: 60_000, tries });
    try {
      const result = await waitForMonitor(conn.unit, {
        signal: ctl.signal,
        onTry: (_s, leftMs) => setCheck({ c: "running", leftMs, tries: ++tries }),
      });
      props.onChecked?.(result);
      // V2.07 answers: check every byte of it landed. Only after a V2.07 send (stock 1.02 has no monitor).
      if (target.what !== "V2.07" || result.state !== "ok" || buildOf(result)?.name !== "V2.07") {
        setCheck({ c: "done", result });
        return;
      }
      setCheck({ c: "done", result, verify: { v: "running" } });
      setCheck({ c: "done", result, verify: await verifyLanded(conn, target) });
    } catch {
      setCheck({ c: "idle" });
    } finally {
      lock.current.release();
    }
  }

  /** Hash the app's flash on the unit against the V2.07 image sent, holding the unit; the latch put back after. */
  async function verifyLanded(c: Connection, target: Target): Promise<Verify> {
    if (!(await lock.current.take())) {
      return { v: "error", message: "Something else is using the unit (another tab of this page): close it and check again." };
    }
    try {
      const image = updateImage(target.bytes);
      try {
        const bad = await verifyApp(c.unit, image, V2);
        return { v: "done", bad, bytes: image.length, built: target.built };
      } finally {
        await c.unit.selectBank(0);
      }
    } catch (e) {
      return { v: "error", message: e instanceof Error ? e.message : String(e) };
    }
  }

  const sendingNow = sending;
  const lockedOut = sendingNow;
  const stepZeroDone = saved === "saved" || saved === "downloaded" || saved === "skipped";
  const gateOk = risksOk && stepZeroDone;
  const gateWhy = !stepZeroDone ? (risksOk ? "after step 0 (save, or skip)" : "after step 0 (save, or skip) and the box above") : "after the box above";

  /** Step 0's capture: a whole one counts, and is kept in this browser for Restore, as Backup & restore keeps it. */
  async function captured(d: CapturedDump) {
    if (!d.complete) return;
    setSaved("saving");
    // "saved" only once the browser has kept it, and only where it outlasts this tab (not the in-memory store)
    try {
      if (props.stores.kind !== "opfs") throw new Error("this browser keeps it only until the tab closes");
      await props.stores.open(props.label).put(captureName(d), dumpSyx(d));
      setSaved("saved");
    } catch {
      setSaved("not-kept");
    }
  }

  const goPanel =
    props.goPanel ??
    (() => {
      location.hash = "panel";
    });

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

      {stage.s === "choose" && (goal === "update" ? <UpdateForMe /> : <RevertForMe />)}

      {stage.s === "choose" && (
        <div class="fw-step0">
          <h3 id="fw-save">0. Save your patterns, songs and Drum Sets</h3>
          <p>
            The SR-18 sends them out of its MIDI OUT (SYSTEM SETUP → SEND OUT MIDI?, then REC); this page keeps the file.
            You can put it back later from Backup &amp; restore
            {goal === "revert" ? ", while the unit runs V2.07 (stock 1.02 can't take it from this page)" : ""}.
          </p>
          {conn ? (
            <CaptureCard conn={conn} compact startLabel="Save them now" onCaptured={captured} />
          ) : (
            <p class="muted">Choose a unit above first.</p>
          )}
          <div class="row">
            {saved === "no" && conn && (
              <>
                <span class="muted">or</span>
                <button onClick={() => setSaved("skipped")}>Skip: nothing to keep</button>
              </>
            )}
            {saved === "saving" && <span class="busy">Keeping it in this browser…</span>}
            {saved === "saved" && <span class="ok">✓ Saved, and kept in this browser (Backup &amp; restore → Restore).</span>}
            {saved === "not-kept" && (
              <span class="bad">
                ✗ Captured, but this browser didn't keep it for later. Download the .syx (above) and keep the file, then:{" "}
                <button onClick={() => setSaved("downloaded")}>I've downloaded it</button>
              </span>
            )}
            {saved === "downloaded" && <span class="ok">✓ Captured; you have the .syx file.</span>}
            {saved === "skipped" && (
              <span class="muted">
                Skipped: nothing saved.{" "}
                <button class="link" onClick={() => setSaved("no")}>
                  Save them after all
                </button>
              </span>
            )}
          </div>
        </div>
      )}

      <h3 id="fw-file">1. Your stock update file</h3>
      <p>
        Alesis' 1.02 update file. Alesis no longer offers it. A copy of Alesis' own update zip is kept at the Internet
        Archive: <Ext href={FW_LINKS.firmwareZip}>archive.org/details/alesis-sr18-firmware-1.02</Ext> (sr18-fw-1.02.zip,
        223 KB).
      </p>
      <p>
        Mac: double-click the zip. Windows: right-click it → Extract All. Inside it, choose{" "}
        <b class="mono">ld32-app-1.02.syx</b> here:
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
      <p class="muted small">
        {goal === "update"
          ? "The page checks it by SHA-256, makes V2.07 from it in this browser, and checks that too. Nothing is uploaded."
          : "The page checks it by SHA-256 and sends it as it is. Nothing is uploaded."}
      </p>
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
          <p class="muted small">
            What it changes is open: <Ext href={FW_LINKS.source}>the source code of V2.07</Ext>.
          </p>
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
        <>
          <RisksBox goal="update" ticked={risksOk} onTick={setRisksOk} />
          <div class="row">
            <button class={gateOk ? "primary" : ""} disabled={!gateOk} onClick={() => ready("V2.07")}>
              Send V2.07 to the unit
            </button>
            {!gateOk && <span class="muted small">{gateWhy}</span>}
          </div>
        </>
      )}
      {!conn && file && <p class="muted">Choose a unit above to send it.</p>}

      {conn && (stage.s === "ready" || stage.s === "stopped") && (
        <>
          <h3>3. Put the unit in Download Ready</h3>
          {stage.s === "stopped" && <p class="warn">{stage.message}</p>}
          {demo && conn.sim && stage.target.what === "V2.07" && <DemoMisjudge conn={conn} />}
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
          <FirmwareTrouble />
        </>
      )}

      {conn && stage.s === "sent" && (
        <>
          <h3>3. Put the unit in Download Ready</h3>
          <p>
            Sent {stage.target.what}. The unit only takes it if it was in Download Ready (its screen counted up while the
            page sent): the check below tells.
          </p>
          <FirmwareTrouble />
          <h3>4. Check the update took</h3>
          <p>Switch the SR-18 off and on again (no keys held), then check: the page asks it for 60 s.</p>
          <p>
            What the unit itself must show: switch it off, hold SYSTEM SETUP and switch it on. The screen shows VERSION,
            then {stage.target.what === "V2.07" ? "V2.07" : "V1.02"}.
          </p>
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
          <CheckResult
            check={check}
            want={stage.target.what}
            goBackup={props.goBackup}
            goPanel={goPanel}
            again={stage.target.what === "V2.07" ? () => void ready("V2.07") : undefined}
          />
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
            first={stepZeroDone ? undefined : "step 0 (save your patterns, songs and Drum Sets, or skip)"}
          />
          {stage.s === "choose" && <RisksBox goal="revert" ticked={risksOk} onTick={setRisksOk} disabled={checkingRom} />}
          <div class="row">
            <button
              class={stockGate.ok && gateOk ? "primary" : ""}
              disabled={!stockGate.ok || checkingRom || !gateOk}
              onClick={() => ready("stock 1.02")}
            >
              Send stock 1.02
            </button>
            <span class="muted small">
              {stockGate.ok
                ? gateOk
                  ? stockGate.how === "factory"
                    ? "your own file, as it is"
                    : "your own file, as it is: without a passed check"
                  : gateWhy
                : "after the check above"}
            </span>
          </div>
          {fileNote && <p class="bad">{fileNote}</p>}
        </>
      )}

    </section>
  );
}

/** Step 4's result in words, and step 5 once V2.07 answers (exported for its tests). */
export function CheckResult({
  check,
  want,
  goBackup,
  goPanel,
  again,
}: {
  check: Check;
  want: Target["what"];
  goBackup?: () => void;
  goPanel?: () => void;
  /** Back to the Download Ready step with the same file (V2.07 only). */
  again?: () => void;
}) {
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
      return (
        <p class="ok">
          ✓ No V2.07 monitor answered in 60 s, as on stock 1.02. Confirm on the unit: SYSTEM SETUP held at power-on shows
          VERSION, then V1.02.
        </p>
      );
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
    const v = check.verify;
    const missing = v?.v === "done" && v.bad.length > 0;
    return (
      <div>
        <p class="ok" title={`monitor ${r.ver},${r.sig}`}>✓ The unit runs V2.07: its V2.07 monitor answers.</p>
        <p class="muted small">
          If the unit's counter never climbed while the page was sending, it was not in Download Ready and already ran
          V2.07: the send did nothing, and nothing was changed.
        </p>
        <VerifyResult verify={v} again={again} />
        {!missing && (
          <>
            <h3 id="fw-first-use">5. First use</h3>
            <p>
              Turn the volume down a little first.{" "}
              {goPanel && (
                <button class="primary" onClick={goPanel}>
                  Open the Panel
                </button>
              )}{" "}
              Press a pad on the page: the SR-18 plays it, and its screen shows there.
            </p>
            <p>
              Then back up the sound ROM (Backup &amp; restore, about 8 h) before any sample work.
              {goBackup && (
                <>
                  {" "}
                  Next:{" "}
                  <button class="link" onClick={goBackup}>
                    ROM backup in Backup & restore →
                  </button>
                </>
              )}
            </p>
          </>
        )}
      </div>
    );
  }
  if (r.state === "error") {
    return (
      <p class="warn">
        ! The V2.07 monitor answers the ping with an error{r.op === null ? "" : ` (op ${r.op})`}: switch the unit off and
        on, and check again.
      </p>
    );
  }
  return (
    <div class="fw-silent">
      <p class="bad">✗ Nothing answered in 60 s. What does the SR-18's screen show?</p>
      <ul class="fw-list">
        <li>
          <b>Download Ready, still:</b> it wasn't restarted (switch it off and on, no keys held, and check again), or the
          send didn't finish: send again.
        </li>
        <li>
          <b>A pattern (its normal screen):</b> most likely it is still on stock. Hold SYSTEM SETUP while switching it on to
          see the version: V1.02 means stock, so send again. V2.07 there means the update took and the page doesn't hear
          the unit: see the cables and ports (Help → Nothing happens?).
        </li>
      </ul>
      {again && (
        <div class="row">
          <button onClick={again}>Send again</button>
        </div>
      )}
    </div>
  );
}

/** The NOR ranges of the pieces that differ, as "0x40000-0x5ffff". */
function ranges(bad: AppPiece[]): string {
  return bad.map(([at, n]) => `0x${at.toString(16)}-0x${(at + n - 1).toString(16)}`).join(", ");
}

/** Step 4's check that every byte of V2.07 landed (exported for its tests). */
export function VerifyResult({ verify, again }: { verify?: Verify; again?: () => void }) {
  if (!verify) return null;
  if (verify.v === "running") {
    return <p class="busy">Checking every byte of V2.07 on the unit (its flash hashed 128 KB at a time, about 2 s)…</p>;
  }
  if (verify.v === "error") {
    return (
      <p class="warn">
        ! The check that every byte landed did not run: {verify.message}. Switch the unit off and on, and check again.
      </p>
    );
  }
  const against = verify.built ? "what this page built" : "the V2.07 file you chose";
  if (!verify.bad.length) {
    return (
      <p class="ok">
        ✓ Every byte of V2.07 is on the unit (checked against {against}) <Untested claim="firmware.verify" />
      </p>
    );
  }
  return (
    <div class="fw-verify-bad">
      <p class="bad">
        ✗ Some of the firmware did not land: bytes differ somewhere in NOR {ranges(verify.bad)} ({verify.bad.length} of{" "}
        {Math.ceil(verify.bytes / 0x20000)} pieces of 128 KB). Send V2.07 again, the whole of it (never part){" "}
        <Untested claim="firmware.verify" />
      </p>
      <p>
        The boot loader sometimes takes a flash erase for failed and skips the rest of that block, leaving it blank (seen
        on our unit, 25 Dec 2026; another whole send put it right). The check hashes 128 KB at a time, so the missing
        bytes are somewhere in that range. Never send part of it: a block at the start of a 128 KB stretch erases the
        whole stretch. Switch the unit off, hold REC while switching it on until the screen says Download Ready, and send
        the whole of V2.07 again.
      </p>
      {again && (
        <div class="row">
          <button class="primary" onClick={again}>
            Send V2.07 again
          </button>
        </div>
      )}
    </div>
  );
}

/** Demo only: have the Demo unit's boot loader misjudge the erase at 0x40000, as our unit did once (a 64-byte hole). */
function DemoMisjudge({ conn }: { conn: Connection }) {
  const sim = conn.sim;
  const [on, setOn] = useState(() => sim?.misjudgeErase.has(0x40000) ?? false);
  if (!sim) return null;
  return (
    <label class="check muted small">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          const want = (e.target as HTMLInputElement).checked;
          if (want) sim.misjudgeErase.add(0x40000);
          else sim.misjudgeErase.delete(0x40000);
          setOn(want);
        }}
      />{" "}
      Demo: the Demo unit's boot loader misjudges the erase at 0x40000 in this send (it leaves 64 bytes blank, as our unit
      did once)
    </label>
  );
}
