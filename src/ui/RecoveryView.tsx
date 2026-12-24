/**
 * Recovery: rebuild one 128 KB sound-ROM sector from the ROM backup in this browser, through the boot loader
 * (Download Ready). For a unit that asserts at boot after a write stopped part-way. The backup must pass the same
 * gate as every write (all 32 banks, SHA256SUMS present and every bank checked: jtx-remote's `build-recovery`).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { SECTOR, SOUND_ROM_AT, buildSectorDownload, checkSectorDownload, recoveryGaps } from "../loader/download";
import { BANK_BYTES, DumpReader, NUM_BANKS, type Stores } from "../rom/dumpstore";
import { OpfsStore } from "../rom/opfs";
import { safetyCopy, safetyText, sha256Hex, type Safety } from "../rom/sums";
import { demoRom, type Connection } from "./connection";
import { download } from "./download";
import { UnitLock } from "./guards";
import { markSoundsChanged } from "./romMarks";
import { DemoScreen, LoaderSend, type SendOutcome } from "./LoaderSend";
import { Untested } from "./Untested";
import { useBackupRunning } from "./BackupView";

export const DEFAULT_SECTOR = 0x480000;

function hx(n: number): string {
  return "0x" + n.toString(16).toUpperCase().padStart(7, "0");
}

/** How many sound-ROM sectors there are (0x80000 up to the end of the 32 MB flash). */
export const SOUND_SECTORS = (NUM_BANKS * BANK_BYTES - SOUND_ROM_AT) / SECTOR;

/**
 * A sound-ROM sector in a player's words: its number among the 252 (from 1) and the bank of the ROM backup it is in
 * (two digits, as the backup's bank grid shows them), e.g. "sector 13 of 252 (bank 02)". The flash address goes only
 * in a secondary line (`SectorAddresses`), the file name and the MIDI log.
 */
export function sectorWords(s: number): string {
  const n = (s - SOUND_ROM_AT) / SECTOR + 1;
  const bank = String(Math.floor(s / BANK_BYTES)).padStart(2, "0");
  return `sector ${n} of ${SOUND_SECTORS} (bank ${bank})`;
}

/** Several sectors in words, joined; "sector 1 of 252 (bank 00), sector 2 of 252 (bank 00)". */
export function sectorsWords(list: readonly number[]): string {
  return list.map(sectorWords).join(", ");
}

/** The flash addresses of some sectors, small and secondary (for jtx-remote and the MIDI log). */
export function SectorAddresses({ sectors }: { sectors: readonly number[] }) {
  if (!sectors.length) return null;
  return (
    <span class="muted small">
      {" "}
      (flash address{sectors.length === 1 ? "" : "es"} <span class="mono">{sectors.map(hx).join(", ")}</span>, as jtx-remote
      and the MIDI log name {sectors.length === 1 ? "it" : "them"})
    </span>
  );
}

/** The sound-ROM sectors a recovery may rewrite: 0x80000 up to the end of the 32 MB NOR (252 of them). */
export function recoverySectors(): number[] {
  const out: number[] = [];
  for (let s = SOUND_ROM_AT; s < NUM_BANKS * BANK_BYTES; s += SECTOR) out.push(s);
  return out;
}

type Stage = { s: "idle" } | { s: "ready" } | { s: "sent" } | { s: "stopped"; message: string };

export function RecoveryView(props: {
  conn: Connection | null;
  stores: Stores;
  label: string;
  demoSpeed: number;
  onRunning?: (on: boolean) => void;
  goBackup?: () => void;
  /** The sector a stopped write named (step 4 sends it here): chosen for the user. */
  sector?: number | null;
}) {
  const { conn, stores, label } = props;
  const store = stores.open(label);
  const demo = conn?.kind === "demo";
  const [safety, setSafety] = useState<Safety | null>(null);
  const [base, setBase] = useState(props.sector ?? DEFAULT_SECTOR);
  useEffect(() => {
    if (props.sector === null || props.sector === undefined || holding) return;
    setBase(props.sector);
    setBuilt(null);
    setStage({ s: "idle" });
  }, [props.sector]);
  const [built, setBuilt] = useState<{ base: number; syx: Uint8Array; sha: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage>({ s: "idle" });
  const [sending, setSending] = useState(false);
  const [demoCheck, setDemoCheck] = useState<string | null>(null);
  const lock = useRef(new UnitLock());

  useEffect(() => () => lock.current.release(), []);
  // From "put it in Download Ready" until the stream is over, nothing else on the page may talk to the unit, and
  // this view stays mounted.
  const holding = stage.s === "ready" || stage.s === "stopped" || sending;
  useEffect(() => {
    props.onRunning?.(holding);
  }, [holding]);
  useEffect(() => () => props.onRunning?.(false), []);
  useEffect(() => {
    let live = true;
    setSafety(null);
    setBuilt(null);
    setStage({ s: "idle" });
    safetyCopy(store).then(
      (s) => live && setSafety(s),
      (e) => live && setSafety({ ok: false, reason: "checksums", note: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      live = false;
    };
  }, [stores, label]);
  // A ROM backup made meanwhile on this page: once it ends, check the backup again (its result only).
  const runningLabel = useBackupRunning();
  useEffect(() => {
    if (runningLabel !== null) return;
    let live = true;
    safetyCopy(store).then(
      (s) => live && setSafety(s),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [runningLabel]);
  useEffect(() => {
    setStage({ s: "idle" });
    setBuilt(null); // built for (and checked against) the unit chosen then
    lock.current.release();
  }, [conn]);
  useEffect(() => {
    if (stage.s === "idle" || stage.s === "sent") lock.current.release();
  }, [stage.s]);

  async function build() {
    setNote(null);
    setBuilt(null);
    setBusy(true);
    try {
      const gate = await safetyCopy(store); // checked again: the backup may have changed since the page showed it
      setSafety(gate);
      if (!gate.ok) {
        setNote(`Not built: ${safetyText(gate)}`);
        return;
      }
      const reader = await DumpReader.open(store);
      if (conn?.kind !== "demo") {
        // The Demo unit's backup is made-up sound data: never write it into a real unit, whatever it is labelled.
        const demoToc = demoRom().subarray(SOUND_ROM_AT, SOUND_ROM_AT + SECTOR);
        if ((await sha256Hex(await reader.read(SOUND_ROM_AT, SECTOR))) === (await sha256Hex(demoToc))) {
          setNote("Not built: this is the Demo unit's backup (made-up sounds), not a real SR-18's. Choose your unit's own backup in Backup & restore.");
          return;
        }
      }
      const syx = await buildSectorDownload(reader.read, base);
      checkSectorDownload(syx);
      setBuilt({ base, syx, sha: await sha256Hex(syx) });
    } catch (e) {
      setNote(`Not built: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (store instanceof OpfsStore) await store.release().catch(() => undefined);
      setBusy(false);
    }
  }

  async function toReady() {
    setNote(null);
    if (!(await lock.current.take())) {
      setNote("Something else is using the unit: a backup or a read on this page, or another tab of it. Let it finish (or close that tab) first.");
      return;
    }
    // A recovery rewrites a sound-ROM sector: going back to stock waits for a check that finds it all factory.
    if (conn) markSoundsChanged(conn, props.label);
    setStage({ s: "ready" });
  }

  function outcome(o: SendOutcome) {
    // After a stop the lock stays held: the unit is still in (or goes back to) Download Ready for a resend.
    if (o.ok) {
      lock.current.release();
      setStage({ s: "sent" });
    } else {
      setStage({
        s: "stopped",
        message: `${o.message} after ${o.sent} of ${o.total} blocks. The sector is not fully rewritten: power-cycle, enter Download Ready again and send again.`,
      });
    }
  }

  async function demoCompare() {
    if (!conn?.sim || !built) return;
    const reader = await DumpReader.open(store);
    const want = await sha256Hex(await reader.read(built.base, SECTOR));
    const got = await sha256Hex(conn.sim.nor.read(built.base, SECTOR));
    if (store instanceof OpfsStore) await store.release().catch(() => undefined);
    setDemoCheck(
      got === want
        ? `✓ The Demo unit's ${sectorWords(built.base)} now matches your backup byte for byte.`
        : `✗ The Demo unit's ${sectorWords(built.base)} differs from your backup.`,
    );
  }

  const ok = safety?.ok === true;
  const backupRunning = runningLabel === label && !ok;
  return (
    <section class="card">
      <h2>
        Recovery: rebuild one sound-ROM sector <Untested claim="recovery.browser" />
      </h2>
      <p>
        The unit says "assert" at boot after a write stopped part-way? The boot loader can rewrite one 128 KB sector
        of the sound ROM from your ROM backup. It runs even when the app does not (hold REC at power-on).
      </p>
      <dl class="facts">
        <dt>ROM backup</dt>
        <dd>
          {safety === null ? (
            "checking…"
          ) : backupRunning ? (
            <span class="busy">A ROM backup of this unit is being made (Backup &amp; restore): this is checked again when it ends.</span>
          ) : (
            <span class={ok ? "ok" : "bad"}>
              {ok ? "✓ " : "✗ "}
              {safetyText(safety)}
            </span>
          )}{" "}
          {safety && !ok && props.goBackup && (
            <button class="link" onClick={props.goBackup}>
              → Backup &amp; restore
            </button>
          )}
        </dd>
      </dl>
      <p class="muted small">
        The backup must be this unit's own, whole (all 32 banks) and pass its checksums: the recovery copies the sector
        from it.
      </p>

      <div class="row">
        <label>
          Sector{" "}
          <select
            value={String(base)}
            disabled={holding}
            onChange={(e) => {
              setBase(Number((e.target as HTMLSelectElement).value));
              setBuilt(null);
              setStage({ s: "idle" });
            }}
            aria-label="Sector"
          >
            {recoverySectors().map((s) => (
              <option value={String(s)} key={s}>
                {sectorWords(s).replace(/^s/, "S")}
              </option>
            ))}
          </select>
        </label>
        <button disabled={!ok || busy || holding} onClick={build}>
          Build
        </button>
      </div>
      <p class="muted small">
        Each bank of the ROM backup holds 8 sectors of 128 KB; the first 4 of bank 00 hold the boot loader and the firmware, not sounds.
        <SectorAddresses sectors={[base]} />
      </p>
      {props.sector !== null && props.sector !== undefined && base === props.sector ? (
        <p class="small">✓ This is the sector the stopped write named: build it, then send it.</p>
      ) : (
        <p class="muted small">
          Choose the sector the stopped write named (Drum Sets says which, and its Recovery link chooses it for you).
        </p>
      )}
      {busy && <p class="busy">Building…</p>}
      {note && <p class="bad">{note}</p>}
      {built && (
        <div class="row">
          <span class="ok">
            ✓ Recovery for {sectorWords(built.base)} built and checked ({Math.round(built.syx.length / 1024)} KB)
          </span>
          <button onClick={() => download(`sr18-recovery-${hx(built.base).toLowerCase()}.syx`, built.syx)}>
            Download .syx
          </button>
          {conn && stage.s === "idle" && (
            <button class="primary" onClick={toReady}>
              Send
            </button>
          )}
        </div>
      )}
      {built && demo && conn?.sim && stage.s === "idle" && (
        <div class="row">
          <button
            onClick={() => {
              conn.sim?.writeNor(built.base, new Uint8Array(SECTOR).fill(0xff));
              setDemoCheck(`The Demo unit's ${sectorWords(built.base)} is now blank, as a write that stopped leaves it.`);
            }}
          >
            Demo: blank this sector on the Demo unit
          </button>
        </div>
      )}

      {built && conn && (stage.s === "ready" || stage.s === "stopped") && (
        <>
          <h3>Put the unit in Download Ready</h3>
          {stage.s === "stopped" && <p class="warn">{stage.message}</p>}
          <LoaderSend
            conn={conn}
            syx={built.syx}
            kind="recovery"
            what={sectorWords(built.base)}
            waits={recoveryGaps(built.syx)}
            lock={lock.current}
            demoSpeed={props.demoSpeed}
            onRunning={setSending}
            onDone={outcome}
          />
          {!sending && (
            <button
              class="link"
              onClick={() => {
                lock.current.release();
                setStage({ s: "idle" });
              }}
            >
              Not now
            </button>
          )}
        </>
      )}
      {built && conn && stage.s === "sent" && (
        <>
          <p class="ok">✓ Sent {sectorWords(built.base)}.</p>
          <p>
            On the unit the counter shows the address reached: it should end at{" "}
            {Math.floor((built.base + SECTOR - 1) / 1024)}k, with no "download csum!". Power-cycle it normally. If it showed
            "download csum!", enter Download Ready again and send again.
          </p>
          {demo && (
            <div class="row">
              <button onClick={() => conn.sim?.powerCycle()}>Demo: power-cycle the unit</button>
              <button onClick={demoCompare}>Demo: compare the sector with the backup</button>
              <DemoScreen conn={conn} />
            </div>
          )}
        </>
      )}
      {demoCheck && <p>{demoCheck}</p>}
    </section>
  );
}
