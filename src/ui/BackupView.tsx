/**
 * Step 3: back up the factory sound ROM into this browser (dumpRom into a DumpStore), import a jtx-remote dump
 * folder instead, and download the backup as a folder or a .tar.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { BANK_BYTES, NUM_BANKS, SUMS, dumpStatus, type DumpStatus, type Stores } from "../rom/dumpstore";
import { DumpError, DumpPaused, dumpRom, type DumpProgress } from "../rom/dumprom";
import { safetyCopy, safetyText, sumsText, type Safety } from "../rom/sums";
import { dumpTar, exportToDirectory, folderName, fromDirectory, fromFileList, fromTar, importDump, type PickedFile } from "../rom/transfer";
import { OpfsStore } from "../rom/opfs";
import type { Connection } from "./connection";
import { download } from "./download";
import { KeepAwake, persistStorage, warnOnLeave, withUnitLock, yieldToPage } from "./guards";
import { UnitPlaying, refuseIfPlaying } from "../write/panel";
import { running as unitRunning } from "../write/stub";
import { PlayingNote } from "./playing";
import { IfUntested, Untested } from "./Untested";
import { isTested } from "../tested";
import { FW_LINKS } from "./FirmwareGuide";

const TOTAL = NUM_BANKS * BANK_BYTES;
const UNIT_RATE = 1.12 * 1024; // bytes a second, as measured through this page on a unit (24 Dec 2026)
/** The Demo unit is paced at this many times a real unit's rate: 32 MB in about a minute, slow enough to pause. */
export const DEMO_SPEEDUP = 400;

type Run =
  | { phase: "idle" }
  | { phase: "running"; bank: number; got: number; ms: number; rereads: number; checked: number }
  | { phase: "paused" | "stopped"; message: string; playing?: boolean }
  | { phase: "done"; message: string };

/**
 * Which unit's ROM backup is being made on this page just now (its label), or null: Restore and Recovery read it to
 * say "a backup is running" instead of "no backup yet". In memory only, for this page's session.
 */
let backingUp: string | null = null;
const backupWatchers = new Set<(label: string | null) => void>();
function announceBackup(label: string | null) {
  backingUp = label;
  for (const f of backupWatchers) f(label);
}
/** The label whose ROM backup is running on this page, or null. */
export function useBackupRunning(): string | null {
  const [now, setNow] = useState(backingUp);
  useEffect(() => {
    backupWatchers.add(setNow);
    setNow(backingUp);
    return () => {
      backupWatchers.delete(setNow);
    };
  }, []);
  return now;
}

export function mb(n: number): string {
  return (n / BANK_BYTES).toFixed(1);
}

export function duration(s: number): string {
  if (!Number.isFinite(s)) return "…";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${m} m`;
  if (m) return `${m} m ${Math.floor(s % 60)} s`;
  return `${Math.max(0, Math.round(s))} s`;
}

/**
 * A unit name as a folder name in the browser's file system: no path separators or characters a file system
 * refuses, not "." or "..", at most 60 characters.
 */
export function safeLabel(raw: string): string {
  const s = raw.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "-").trim().slice(0, 60).trim();
  return !s || s === "." || s === ".." ? "My SR-18" : s;
}

export function BackupView(props: {
  conn: Connection | null;
  stores: Stores;
  label: string;
  setLabel: (l: string) => void;
  onChanged: () => void;
  /** Told when a backup starts and stops, so the page keeps this view alive (and the unit choice fixed) meanwhile. */
  onRunning?: (on: boolean) => void;
  /** Go to the Remote panel (to press STOP when the unit is playing). */
  goRemote?: () => void;
  /** The running backup's progress in words, for the banner on other pages (null when none runs). */
  onProgress?: (text: string | null) => void;
  goBanks?: () => void;
}) {
  const { conn, stores, label } = props;
  const store = stores.open(label);
  const [status, setStatus] = useState<DumpStatus | null>(null);
  const [safety, setSafety] = useState<Safety | null>(null);
  const [run, setRun] = useState<Run>({ phase: "idle" });
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [awake, setAwake] = useState(false);
  const stop = useRef(false);
  const live = useRef<DumpStatus | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tarInput = useRef<HTMLInputElement>(null);
  const demo = conn?.kind === "demo";
  const running = run.phase === "running";
  const onRunning = props.onRunning;

  useEffect(() => {
    onRunning?.(running);
  }, [running]);
  useEffect(() => {
    if (running) announceBackup(label);
    else if (backingUp === label) announceBackup(null);
  }, [running, label]);
  useEffect(() => () => announceBackup(null), []);

  async function refresh() {
    const s = await dumpStatus(store);
    live.current = s;
    setStatus(s);
    setSafety(s.sums ? await safetyCopy(store) : null);
    setLabels(await stores.labels());
  }

  useEffect(() => {
    setRun({ phase: "idle" });
    setNote(null);
    void refresh();
  }, [label, stores]);

  useEffect(() => () => {
    stop.current = true;
    warnOnLeave(false);
  }, []);

  async function start() {
    if (!conn) return;
    setNote(null);
    const awakeKeeper = new KeepAwake();
    stop.current = false;
    const t = { rereads: 0, checked: 0 };
    const outcome = await withUnitLock(async (): Promise<Run> => {
      // Pinged under the lock: another tab driving the unit would otherwise see this ping's reply among its own.
      const ping = await conn.unit.pingState().catch(() => ({ state: "silent" as const }));
      if (ping.state !== "ok") {
        return { phase: "stopped", message: "The unit does not answer as V2.07. Press Check unit first (the backup needs the V2.07 monitor)." };
      }
      // A playing unit re-latches the flash bank under the reads, and under the unit's own hash of them (so a sector
      // read and hashed while it plays can match and still be the wrong bank): checked here, before each bank, and
      // after each sector's hash (checked or not). A stop leaves the sector in the .part; Resume checks it on the
      // unit again before going on.
      try {
        await refuseIfPlaying(conn.unit);
      } catch (e) {
        if (e instanceof UnitPlaying) return { phase: "stopped", message: "Not started", playing: true };
        throw e;
      }
      warnOnLeave(true);
      await awakeKeeper.start();
      setAwake(awakeKeeper.held);
      await persistStorage();
      setRun({ phase: "running", bank: -1, got: 0, ms: 0, ...t });
      let lastPaint = 0;
      const progress = async (p: DumpProgress) => {
        const s = live.current;
        const e = p.event;
        if (s && "bank" in e) {
          const row = s.banks[e.bank];
          if (row) {
            if (e.kind === "piece") {
              row.state = "part";
              s.bytes += Math.max(0, e.at - row.bytes);
              row.bytes = Math.max(row.bytes, e.at);
            } else if (e.kind === "bank-done") {
              row.state = "done";
              s.bytes += BANK_BYTES - row.bytes;
              row.bytes = BANK_BYTES;
              s.done++;
            }
          }
        }
        if (e.kind === "reread" || e.kind === "checked") await refuseIfPlaying(conn.unit);
        if (e.kind === "reread") t.rereads++;
        if (e.kind === "checked") t.checked++;
        const now = performance.now();
        if (e.kind !== "piece" || now - lastPaint > 100) {
          lastPaint = now;
          setStatus(s ? { ...s, banks: [...s.banks] } : s);
          setRun({ phase: "running", bank: "bank" in e ? e.bank : -1, got: p.got, ms: p.elapsedMs, ...t });
          setAwake(awakeKeeper.held);
        }
        if (demo) {
          const due = (p.got / (UNIT_RATE * DEMO_SPEEDUP)) * 1000 - p.elapsedMs;
          if (due > 4) await new Promise((r) => setTimeout(r, due));
          else await yieldToPage();
        }
      };
      try {
        await dumpRom(conn.unit, store, {
          progress,
          shouldStop: () => stop.current,
          beforeBank: () => refuseIfPlaying(conn.unit),
        });
        return { phase: "done", message: "" } as Run;
      } catch (e) {
        if (e instanceof DumpPaused) return { phase: "paused", message: "Paused. Resume carries on where it stopped." } as Run;
        if (e instanceof UnitPlaying) return { phase: "stopped", message: "Stopped (Resume carries on from there)", playing: true } as Run;
        // A sector whose hash kept differing: most likely the unit started playing meanwhile.
        if (e instanceof DumpError && (await unitRunning(conn.unit).catch(() => false))) {
          return { phase: "stopped", message: "Stopped (Resume carries on from there)", playing: true } as Run;
        }
        const msg = e instanceof DumpError ? e.message : `The backup stopped: ${e instanceof Error ? e.message : String(e)}`;
        return { phase: "stopped", message: `${msg} Start again to carry on from there.` } as Run;
      } finally {
        awakeKeeper.stop();
        setAwake(false);
        warnOnLeave(false);
        if (store instanceof OpfsStore) await store.release().catch(() => undefined);
      }
    });
    if (outcome === "busy") {
      setRun({ phase: "stopped", message: "Another tab of this page is driving the unit. Close it, or finish there." });
      return;
    }
    if (outcome.phase === "done") {
      const s = await dumpStatus(store);
      outcome.message =
        s.done === NUM_BANKS ? "All 32 banks are in." : `${s.done} of 32 banks are in.`;
    }
    setRun(outcome);
    await refresh();
    props.onChanged();
  }

  async function doImport(files: PickedFile[]) {
    setNote(null);
    setBusy("Checking the folder…");
    try {
      // Under the unit lock: a backup running in another tab writes these same files.
      const res = await withUnitLock(() =>
        importDump(files, store, (k, n) => setBusy(`Checking and copying… ${Math.round((100 * k) / n)}%`)),
      );
      if (res === "busy") setNote("✗ Not imported: a backup is running in another tab of this page. Finish or pause it there first.");
      else
        setNote(
          res.ok
            ? `✓ Imported: ${res.note}.`
            : `✗ Not imported: ${res.why.replace(/ Carry on in Backup & restore: it resumes where it stopped\./, " Choose a folder with all 32 banks, or make the backup here.")}`,
        );
      await persistStorage();
    } catch (e) {
      setNote(`✗ Not imported: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      // Close the files the import wrote, or another tab could not write them (OPFS sync handles are exclusive).
      if (store instanceof OpfsStore) await store.release().catch(() => undefined);
      setBusy(null);
      await refresh();
      props.onChanged();
    }
  }

  /** A ROM backup as one .tar (the page's own download, or a one-folder tar of a dump): the same check as a folder. */
  async function doImportTar(f: File) {
    setNote(null);
    setBusy("Reading the archive…");
    let picked;
    try {
      picked = fromTar(new Uint8Array(await f.arrayBuffer()));
    } catch (e) {
      picked = { ok: false as const, why: `That file can't be read: ${e instanceof Error ? e.message : String(e)}.` };
    }
    if (!picked.ok) {
      setBusy(null);
      return setNote(`✗ Not imported: ${picked.why}`);
    }
    await doImport(picked.files);
  }

  async function pickImport() {
    const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (picker) {
      try {
        await doImport(await fromDirectory(await picker({ mode: "read" })));
      } catch (e) {
        if (!(e instanceof DOMException && e.name === "AbortError")) setNote(`✗ ${e instanceof Error ? e.message : String(e)}`);
      }
    } else fileInput.current?.click();
  }

  async function exportFolder() {
    const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) return;
    try {
      setBusy("Writing the files…");
      const name = await exportToDirectory(store, await picker({ mode: "readwrite" }));
      setNote(`✓ Written to the folder ${name}.`);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setNote(`✗ ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function exportTar() {
    setBusy("Building the .tar…");
    try {
      download(`${folderName(label)}.tar`, await dumpTar(store), "application/x-tar");
    } catch (e) {
      setNote(`✗ ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  /** All 32 banks are in but SHA256SUMS is not (the tab closed between the last bank and the sums): write it. */
  async function writeSums() {
    setBusy("Writing SHA256SUMS…");
    try {
      await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
      if (store instanceof OpfsStore) await store.release().catch(() => undefined);
    } catch (e) {
      setNote(`✗ ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
      await refresh();
      props.onChanged();
    }
  }

  async function remove() {
    if (!confirm(`Delete the ROM backup "${label}" from this browser? Download it first if you want to keep it.`)) return;
    if ((await withUnitLock(() => stores.removeLabel(label))) === "busy") {
      setNote("✗ Not deleted: a backup is running in another tab of this page.");
      return;
    }
    setRun({ phase: "idle" });
    await refresh();
    props.onChanged();
  }

  const s = status;
  const stored = s?.bytes ?? 0;
  const rate = run.phase === "running" && run.ms > 2000 ? (run.got * 1000) / run.ms : null;
  const left = (TOTAL - stored) / (rate ?? (demo ? UNIT_RATE * DEMO_SPEEDUP : UNIT_RATE));
  const complete = s?.done === NUM_BANKS;
  const progressText = running ? `${s?.done ?? 0} of ${NUM_BANKS} banks in, about ${duration(left)} left` : null;
  useEffect(() => {
    props.onProgress?.(progressText);
  }, [progressText]);
  useEffect(() => () => props.onProgress?.(null), []);
  const canFolder = typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

  return (
    <section class="card">
      <h2>ROM backup</h2>
      <p>
        A copy of the unit's sound ROM (its built-in sounds): 32 MB in 32 banks, about 8 h over MIDI (about 15 min
        a bank). It is kept in this browser and can be downloaded. Every write to the unit needs it, as the way back.
        Make it before any write, while the sounds are still the factory ones. Keep this tab in front; the screen
        stays awake. A stop resumes where it left off.
      </p>
      {demo && (
        <p class="note">
          Demo unit: it runs {DEMO_SPEEDUP} times faster than a real unit (about {(UNIT_RATE * DEMO_SPEEDUP / 1024).toFixed(0)} KB/s), so the
          whole backup takes about a minute here instead of about 8 h. Its sound ROM is a small made-up one (14 samples),
          and one byte is garbled on the way so you can see a sector read again.
        </p>
      )}
      {stores.kind === "memory" && (
        <p class="note bad">
          This browser can't keep files for this page (no Origin Private File System), so the backup lasts only while
          this tab is open. Download it when it is done.
        </p>
      )}
      <div class="row">
        <label>
          Unit name{" "}
          <input
            list="labels"
            value={label}
            disabled={running || demo}
            onChange={(e) => props.setLabel(safeLabel((e.target as HTMLInputElement).value))}
          />
          <datalist id="labels">{labels.map((l) => <option value={l} key={l} />)}</datalist>
        </label>
        <span class="muted">One backup per unit: banks differ between units and firmware.</span>
      </div>

      {s && <BankGrid status={s} current={run.phase === "running" ? run.bank : -1} />}

      <p class="stats">
        {rate !== null ? `${(rate / 1024).toFixed(2)} KB/s · ` : ""}
        {mb(stored)} / 32 MB
        {!complete && ` · ${running ? "" : "about "}${duration(left)} left`}
        {run.phase === "running" && (
          <>
            {" "}
            · {run.checked} sector{run.checked === 1 ? "" : "s"} checked against the unit's own hash ✓
            {run.rereads ? ` · ${run.rereads} read again` : ""}
          </>
        )}
      </p>
      {running && (
        <p class="muted">
          Do not play the unit or send it other MIDI meanwhile. {awake ? "The screen is kept awake." : "The screen may sleep: keep this tab in front."}
        </p>
      )}

      <div class="row">
        {!running && !complete && (
          <button class="primary" disabled={!conn || !!busy} onClick={start}>
            {stored ? "Resume the backup" : "Start the backup"}
          </button>
        )}
        {running && (
          <button
            onClick={() => {
              stop.current = true;
            }}
          >
            Pause
          </button>
        )}
        {!running && (
          <button disabled={!!busy} onClick={pickImport}>
            Import a backup folder
          </button>
        )}
        {!running && (
          <button disabled={!!busy} onClick={() => tarInput.current?.click()}>
            Import a backup .tar
          </button>
        )}
        <input
          ref={tarInput}
          type="file"
          hidden
          accept=".tar,application/x-tar"
          aria-label="ROM backup .tar"
          onChange={(e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (f) void doImportTar(f);
            (e.target as HTMLInputElement).value = "";
          }}
        />
        <input
          ref={fileInput}
          type="file"
          hidden
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={(e) => {
            const f = (e.target as HTMLInputElement).files;
            if (f?.length) void doImport(fromFileList(f));
            (e.target as HTMLInputElement).value = "";
          }}
        />
        {!running && (
          <span class="muted">(one downloaded from this page, or made by jtx-remote; it replaces this browser's backup of “{label}”)</span>
        )}
      </div>
      {!running && (
        <p class="muted small fw-factory-rom">
          No backup of your own? A dump of the factory sound ROM (SOUNDROM V1.06d) is kept at the Internet Archive:{" "}
          <a href={FW_LINKS.soundRom} target="_blank" rel="noopener noreferrer">
            archive.org/details/alesis-sr18-sound-rom-v1.06d
          </a>
          . Its .tar can be imported here with Import a backup .tar, and the page checks all 32 banks on import. It is the
          factory sound ROM, not your own unit's backup: if your unit shows another SOUNDROM version (SYSTEM SETUP held at
          power-on), it is not the same.
        </p>
      )}
      {!conn && !complete && <p class="muted">Choose a unit at the top (or a Demo unit) to back it up.</p>}

      {run.phase === "paused" && <p class="warn">{run.message}</p>}
      {run.phase === "stopped" && !run.playing && <p class="bad">{run.message}</p>}
      {run.phase === "stopped" && run.playing && <PlayingNote what={run.message} goRemote={props.goRemote} retry={conn && !busy ? start : undefined} />}
      {run.phase === "done" && <p class="ok">✓ {run.message}</p>}
      {busy && <p class="busy">{busy}</p>}
      {note && <p class={note.startsWith("✓") ? "ok" : "bad"}>{note}</p>}

      {complete && (
        <div class="done-box">
          <p class={safety?.ok ? "ok" : "bad"}>
            {safety?.ok
              ? "✓ Backup complete and verified: all 32 banks match their checksums."
              : safety
                ? safetyText(safety)
                : "All 32 banks are in, but there is no checksum file (SHA256SUMS) yet."}
            {!s?.sums && (
              <>
                {" "}
                <button disabled={!!busy} onClick={writeSums}>
                  Write SHA256SUMS
                </button>
              </>
            )}
          </p>
          <div class="row">
            {canFolder && (
              <button disabled={!!busy || running} onClick={exportFolder}>
                Download as folder
              </button>
            )}
            <button disabled={!!busy || running} onClick={exportTar}>
              Download .tar
            </button>
          </div>
          {safety?.ok && (conn || props.goBanks) && (
            <p>
              Next:{" "}
              {conn && (
                <button
                  class="link"
                  onClick={() => document.getElementById("usermem")?.scrollIntoView?.({ block: "start" })}
                >
                  User-memory backup (your patterns, songs and Drum Sets) ↓
                </button>
              )}
              {conn && props.goBanks && ", then "}
              {props.goBanks && (
                <button class="link" onClick={props.goBanks}>
                  Drum Sets →
                </button>
              )}
            </p>
          )}
          <p class="muted">The downloaded folder can be imported here again (in another browser, say), and jtx-remote reads it too.</p>
        </div>
      )}
      {!running && (stored > 0 || s?.sums) && (
        <p>
          <button class="link" onClick={remove}>
            Delete this backup from the browser
          </button>
        </p>
      )}
      {(!isTested("backup.sector-hash") || !isTested("backup.rate-hours")) && (
        <p class="muted">
          <IfUntested claim="backup.sector-hash">
            The check of each sector against the unit's own hash is <Untested claim="backup.sector-hash" /> on a unit
            through the browser.{" "}
          </IfUntested>
          <IfUntested claim="backup.rate-hours">
            The rate over hours in a tab is <Untested claim="backup.rate-hours" />.
          </IfUntested>
        </p>
      )}
    </section>
  );
}

function BankGrid({ status, current }: { status: DumpStatus; current: number }) {
  return (
    <ol class="banks" aria-label="Banks">
      {status.banks.map((b) => {
        const pct = Math.floor((100 * b.bytes) / BANK_BYTES);
        const text = b.state === "done" ? "✓" : b.state === "part" ? `${pct}%` : "·";
        return (
          <li key={b.bank} class={`bank ${b.state}${b.bank === current ? " current" : ""}`} title={`bank ${b.bank}: ${b.state === "done" ? "done" : `${pct}%`}`}>
            <span class="n">{String(b.bank).padStart(2, "0")}</span>
            <span class="v">{text}</span>
            {b.state === "part" && <span class="bar" style={{ width: `${pct}%` }} />}
          </li>
        );
      })}
    </ol>
  );
}
