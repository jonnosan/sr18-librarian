/**
 * Going back to stock 1.02, its first step: "Check the sound ROM is factory". Stock 1.02 has no monitor, so after
 * the revert the sound ROM can't be checked or rewritten over MIDI: a bank's samples would stay there for good (until
 * the unit runs V2.07 again). So before the stock send is offered, the unit (answering as V2.07) hashes each of its
 * 252 sound-ROM sectors and the page compares them with the factory hashes it carries (`checkFactory` against
 * SOUNDROM_V106D: one unit's SOUNDROM V1.06d dump; other versions untested: claim `soundrom.other-versions`). No ROM backup is needed for that.
 *
 * Outcomes: all match (the send is enabled); some differ (listed; put back through Restore first, then check again:
 * the send stays locked, with no override, even with no backup in the browser); an unknown sound ROM (most differ:
 * compare with this unit's own backup if the browser has it, else a typed override); the unit silent (already stock,
 * the cables, or Download Ready already: a tick to send anyway). A unit this page has written or found changed
 * (romMarks.ts) gets neither the override nor the tick until a check finds it all factory, and the unit is held (the
 * step's Web Lock) from the check until the send, so nothing else can write it in between.
 *
 * The Demo unit is checked against its own made-up factory set, so every outcome can be tried: a Demo button
 * changes a byte of one sector, and another compares it with SOUNDROM V1.06d instead (which it isn't).
 */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { DumpReader, type Stores } from "../rom/dumpstore";
import { OpfsStore } from "../rom/opfs";
import { SOUNDROM_V106D, tableFromDump, tableFromImage, type FactorySet } from "../rom/factory";
import { safetyCopy, safetyText } from "../rom/sums";
import { checkFactory, type FactoryReport } from "../write/install";
import { DEFAULT_STUB, NOR_END, SECTOR, SOUNDROM_LO, running } from "../write/stub";
import { PLAYING } from "../write/panel";
import { DEMO_BACKUP_REFUSED, isDemoBackup } from "./bankflow";
import { buildOf, demoRom, type Connection } from "./connection";
import { yieldToPage, type UnitLock } from "./guards";
import { markSoundsChanged, soundsChangedAt } from "./romMarks";
import { Bar, hx7 } from "./WriteParts";
import { IfUntested, Untested } from "./Untested";
import { XR20_FACTORY, Xr20Lead, isXr20, type Found } from "./product";

const SECTORS = (NOR_END - SOUNDROM_LO) / SECTOR;
/** What has to be typed to send stock over a sound ROM the page can't vouch for. */
export const OVERRIDE_WORD = "STOCK";
/** The sector the Demo button changes (it holds the Demo unit's first samples), and the byte in it. */
export const DEMO_EDIT_AT = 0x90000 + 0x40;

let demoSet: FactorySet | null = null;
/** The Demo unit's factory set: its made-up ROM's sector hashes (no Alesis bytes). */
export function demoFactorySet(): FactorySet {
  return (demoSet ??= tableFromImage(demoRom(), "the Demo unit's factory set"));
}

type Run =
  | { r: "idle" }
  | { r: "pinging" }
  | { r: "hashing"; k: number; n: number; against: string }
  | { r: "done"; rep: FactoryReport; set: FactorySet; own: boolean }
  | { r: "silent"; error: boolean }
  | { r: "failed"; message: string };

/** Whether the stock send may be offered, and how it was let through. */
export type StockGate = { ok: false } | { ok: true; how: "factory" | "override" | "silent" };

export function StockCheck(props: {
  conn: Connection;
  stores: Stores;
  label: string;
  /** What step 1 found: an Akai XR20 gets a note that the built-in table won't match (its sounds differ). */
  found?: Found | null;
  onGate: (g: StockGate) => void;
  onRunning?: (on: boolean) => void;
  goRestore?: () => void;
  /**
   * The step's hold on the unit (its Web Lock): taken for the check and kept once it has a result, until the stock
   * send has run or the step is left, so no other tab or step can write the sound ROM between the check and the send.
   */
  lock: UnitLock;
  /** A step that must come first (the Firmware tab's step 0: the check then keeps the unit's lock, and a capture
   *  needs it), as the words shown beside the dimmed button. */
  first?: string;
}) {
  const { conn } = props;
  const demo = conn.kind === "demo";
  const [run, setRun] = useState<Run>({ r: "idle" });
  const [typed, setTyped] = useState("");
  const [ticked, setTicked] = useState(false);
  const [backupOk, setBackupOk] = useState<boolean | null>(null);
  const [backupNote, setBackupNote] = useState<string | null>(null);
  const [demoV106D, setDemoV106DState] = useState(false);
  // What the check compares with is read from here, not from this render's closure: a press right after the tick (before
  // the next render) must still use the ticked choice.
  const v106dNow = useRef(false);
  const setDemoV106D = (on: boolean) => {
    v106dNow.current = on;
    setDemoV106DState(on);
  };
  const [demoEdited, setDemoEdited] = useState(false);
  const [lastOwn, setLastOwn] = useState(false);
  const busy = run.r === "pinging" || run.r === "hashing";

  useEffect(() => {
    props.onRunning?.(busy);
  }, [busy]);
  useEffect(() => () => props.onRunning?.(false), []);

  // A different unit starts over. A layout effect: it runs with the render that shows the check. Preact leaves a plain
  // effect until after the paint (up to 35 ms or more on a busy machine), and a tick made in that gap was undone by it.
  useLayoutEffect(() => {
    setRun({ r: "idle" });
    setTyped("");
    setTicked(false);
    setLastOwn(false);
    // An XR20's factory sounds are not the built-in set: its Demo unit compares with SOUNDROM V1.06d by default, so
    // the check comes out unknown and falls to the unit's own backup, as on a real XR20.
    setDemoV106D(conn.sim?.product === "xr20");
    setDemoEdited(conn.sim ? conn.sim.nor.read(DEMO_EDIT_AT, 1)[0] !== demoRom()[DEMO_EDIT_AT] : false);
    // Keyed on the unit itself, not the Connection object: the page may hand over a fresh Connection for the same unit
    // (after Check unit, say), and that must not undo what the user just set here.
  }, [conn.sim ?? conn.port]);

  // A result says what it was compared with: changing that makes it stale.
  useEffect(() => {
    setRun((r) => (r.r === "pinging" || r.r === "hashing" ? r : { r: "idle" }));
  }, [demoV106D]);

  // Is there a complete ROM backup of this unit in the browser (the set to compare with when the unit's isn't V1.06d)?
  useEffect(() => {
    let live = true;
    safetyCopy(props.stores.open(props.label))
      .then((s) => live && (setBackupOk(s.ok), setBackupNote(s.ok ? null : safetyText(s))))
      .catch(() => live && setBackupOk(false));
    return () => {
      live = false;
    };
  }, [props.stores, props.label, run.r]);

  // Typed override: only for a sound ROM the page doesn't know (most sectors differ) and no backup of this unit to
  // compare with, so it can't tell edits from another version. Some sectors that differ from a known set are edits:
  // no override, whatever the browser holds. They must be put back first, while V2.07 runs (stock 1.02 can't).
  // A unit this page has written, or found changed, gets neither the override nor the silent unit's tick until a
  // check finds it all factory (romMarks.ts): otherwise "check again in Download Ready" would get round the check.
  const changedAt = soundsChangedAt(conn, props.label);
  const overrideAllowed = !changedAt && ((run.r === "done" && run.rep.unknown && (run.own || backupOk !== true)) || run.r === "silent");
  const gate: StockGate =
    run.r === "done" && run.rep.matches
      ? { ok: true, how: "factory" }
      : run.r === "done" && overrideAllowed && typed.trim().toUpperCase() === OVERRIDE_WORD
        ? { ok: true, how: "override" }
        : run.r === "silent" && overrideAllowed && ticked
          ? { ok: true, how: "silent" }
          : { ok: false };
  useEffect(() => props.onGate(gate), [gate.ok, gate.ok && gate.how]);

  async function check(own: boolean) {
    setTyped("");
    setTicked(false);
    setLastOwn(own);
    setRun({ r: "pinging" });
    const body = async (): Promise<Run> => {
      let set: FactorySet;
      if (own) {
        const store = props.stores.open(props.label);
        try {
          const gate = await safetyCopy(store);
          if (!gate.ok) return { r: "failed", message: `No complete backup to compare with: ${safetyText(gate)}` } as Run;
          const reader = await DumpReader.open(store);
          if (!demo && (await isDemoBackup(reader.read))) return { r: "failed", message: DEMO_BACKUP_REFUSED } as Run;
          set = await tableFromDump(reader.read, "this unit's own backup in this browser");
        } finally {
          if (store instanceof OpfsStore) await store.release().catch(() => undefined);
        }
      } else set = demo && !v106dNow.current ? demoFactorySet() : SOUNDROM_V106D;
      let ping = await conn.unit.pingState();
      for (let i = 1; i < 3 && ping.state !== "ok"; i++) ping = await conn.unit.pingState();
      if (ping.state !== "ok") return { r: "silent", error: ping.state === "error" } as Run;
      // An answer this page doesn't know (another build) gets nothing more: its memory map is not known
      if (!buildOf(ping)) return { r: "failed", message: `The unit answers as an unknown build (monitor ${ping.ver},${ping.sig}), not V2.07: the page sends it nothing more, so it can't check the sound ROM or send stock 1.02 to it.` } as Run;
      // The hashes are of whatever bank is latched: a playing unit re-latches it under them (as for a backup).
      if (await running(conn.unit)) return { r: "failed", message: `${PLAYING}, then check again.` } as Run;
      setRun({ r: "hashing", k: 0, n: SECTORS, against: set.name });
      const rep = await checkFactory(conn.unit, set, {
        stub: DEFAULT_STUB,
        progress: async (k, n) => {
          if (k % 4 === 0 || k === n) setRun({ r: "hashing", k, n, against: set.name });
          await yieldToPage();
        },
      });
      if (await running(conn.unit)) return { r: "failed", message: `${PLAYING}, then check again.` } as Run;
      // Edits to a known set mark the unit; a check that finds it all factory is the only thing that clears it.
      if (rep.matches) markSoundsChanged(conn, props.label, false);
      else if (!rep.unknown) markSoundsChanged(conn, props.label, true);
      return { r: "done", rep, set, own } as Run;
    };
    // The unit is held from the check until the stock send has run (or this step is left): another tab or step can't
    // change the sound ROM after the check has passed.
    if (!(await props.lock.take())) {
      setRun({ r: "failed", message: "Something else is using the unit (on this page or in another tab). Let it finish first." });
      return;
    }
    const out = await body().catch((e) => ({ r: "failed", message: e instanceof Error ? e.message : String(e) }) as Run);
    if (out.r !== "done" && out.r !== "silent") props.lock.release();
    setRun(out);
  }

  function demoEdit() {
    const sim = conn.sim;
    if (!sim) return;
    const b = sim.nor.read(DEMO_EDIT_AT, 1)[0] as number;
    sim.writeNor(DEMO_EDIT_AT, [b ^ 0x5a]);
    setDemoEdited(!demoEdited);
    // The sound ROM changed under the last check: it no longer counts (the send waits for a new one).
    setRun({ r: "idle" });
    setTyped("");
    setTicked(false);
  }

  return (
    <div class="stock-check">
      <h3>2. Check the sound ROM is factory</h3>
      <p>
        Going back to stock 1.02: stock 1.02 has no memory monitor, so once the unit runs it the page can no longer
        check or rewrite the sound ROM. Any samples a bank put there would stay until the unit runs V2.07 again. So
        first this check:
      </p>
      <p class="muted small">
        The unit must be switched on normally and answer as V2.07 (not in Download Ready), and stay stopped. It hashes
        each of its {SECTORS} sound-ROM sectors and the page compares them with the factory hashes it carries:{" "}
        {SOUNDROM_V106D.name}, from one unit's dump.{" "}
        <IfUntested claim="soundrom.other-versions">
          Other sound-ROM versions are <Untested claim="soundrom.other-versions" />.{" "}
        </IfUntested>
        No ROM backup is needed.
      </p>
      {isXr20(props.found ?? null) && (
        <p class="note xr20">
          <Xr20Lead /> {XR20_FACTORY}
        </p>
      )}
      {demo && (
        <div class="row">
          <button disabled={busy} onClick={demoEdit}>
            {demoEdited ? "Demo: put that sound back" : "Demo: change one of the unit's sounds"}
          </button>
          <label class="check">
            <input type="checkbox" checked={demoV106D} disabled={busy} onChange={(e) => setDemoV106D((e.target as HTMLInputElement).checked)} />
            Demo: compare with {SOUNDROM_V106D.name} instead of the Demo unit's own made-up set
          </label>
        </div>
      )}
      <div class="row">
        <button
          class={run.r === "idle" ? "primary" : ""}
          disabled={busy || !!props.first}
          title={props.first ? `After ${props.first}` : undefined}
          data-against={demo && !demoV106D ? "demo" : SOUNDROM_V106D.name}
          onClick={() => check(lastOwn && run.r === "done")}
        >
          {run.r === "idle" ? "Check the sound ROM" : "Check again"}
        </button>
        {props.first && <span class="muted small">after {props.first}</span>}
      </div>
      {run.r === "pinging" && <p class="busy">Asking the unit for the V2.07 monitor…</p>}
      {run.r === "hashing" && (
        <p class="stats">
          Hashing on the unit <Bar done={run.k} total={run.n} /> {run.k} / {run.n} sectors (against {run.against})
        </p>
      )}
      {run.r === "failed" && <p class="bad">✗ {run.message}</p>}
      {run.r === "done" && <Outcome run={run} backupOk={backupOk} backupNote={backupNote} busy={busy} compareOwn={() => check(true)} goRestore={props.goRestore} />}
      {run.r === "silent" && (
        <>
          <p class="warn">
            ! The unit doesn't answer as V2.07{run.error ? " (it answers the ping with an error: power-cycle it and check again)" : ""}.
            Either it already runs stock 1.02 (then there is nothing to check, and its sound ROM can no longer be changed
            over MIDI), or it is in Download Ready already (switch it on normally and check again), or the cables or ports
            are wrong (Check unit's cable self-test).
          </p>
          {changedAt ? (
            <p class="bad">
              ✗ This page changed this unit's sound ROM, or a check found it changed ({new Date(changedAt).toLocaleString()}),
              and no check has found it all factory since. So stock 1.02 stays locked: switch the unit on normally (not in
              Download Ready), put the sounds back (Restore → Factory sound ROM) and check again.
            </p>
          ) : (
            <label class="check">
              <input type="checkbox" checked={ticked} onChange={(e) => setTicked((e.target as HTMLInputElement).checked)} />
              The unit already runs stock 1.02, or I accept sending stock 1.02 without the check: any changed samples stay
              in the sound ROM until the unit runs V2.07 again.
            </label>
          )}
        </>
      )}
      {run.r === "done" && run.rep.unknown && changedAt && (
        <p class="bad">
          ✗ This page changed this unit's sound ROM, or a check found it changed ({new Date(changedAt).toLocaleString()}),
          so there is no typed way past the check: stock 1.02 stays locked until a check finds every sector factory.
        </p>
      )}
      {run.r === "done" && overrideAllowed && (
        <div class="row">
          <label>
            Type {OVERRIDE_WORD} to send stock 1.02 anyway{" "}
            <input class="mono" value={typed} aria-label={`Type ${OVERRIDE_WORD}`} onInput={(e) => setTyped((e.target as HTMLInputElement).value)} size={8} />
          </label>
        </div>
      )}
    </div>
  );
}

function Outcome(props: {
  run: Extract<Run, { r: "done" }>;
  backupOk: boolean | null;
  backupNote: string | null;
  busy: boolean;
  compareOwn: () => void;
  goRestore?: () => void;
}) {
  const { rep, set, own } = props.run;
  const n = rep.differ.length;
  if (rep.matches) {
    return <p class="ok">✓ All {SECTORS} sectors match {set.name}: the sound ROM is factory. Stock 1.02 can be sent.</p>;
  }
  if (rep.unknown) {
    if (own) {
      return (
        <>
          <p class="bad">
            ✗ {n} of {SECTORS} sectors differ from the backup in this browser too: it is not this unit's backup, so the page
            can't tell what changed.
          </p>
          <p>
            If a bank changed any samples, they stay in the sound ROM after going back to stock 1.02, until the unit runs
            V2.07 again and they are put back from this unit's own backup.
          </p>
        </>
      );
    }
    return (
      <>
        <p class="warn">
          ! This unit's sound ROM isn't the {set.name} set this page knows ({n} of {SECTORS} sectors differ): another
          sound-ROM version (hold SYSTEM SETUP at power-on: the screen shows SOUNDROM), or banks that differ between
          units. That is not a sign of edits.
        </p>
        {props.backupOk ? (
          <div class="row">
            <button class="primary" disabled={props.busy} onClick={props.compareOwn}>
              Compare with this unit's backup in this browser
            </button>
          </div>
        ) : (
          <>
            <p>
              The page can't tell whether a bank changed any samples: that needs this unit's own complete ROM backup in
              this browser. {props.backupNote ?? ""}
            </p>
            <p>
              If a bank did change samples, they stay in the sound ROM after going back to stock 1.02, until the unit
              runs V2.07 again and they are put back.
            </p>
          </>
        )}
      </>
    );
  }
  return (
    <>
      <p class="bad">✗ Some of the unit's sounds are not the factory ones.</p>
      <details class="more">
        <summary>
          Where: {n} of {SECTORS} sound-ROM sectors differ from {set.name}
        </summary>
        <span class="mono small">{rep.differ.map(hx7).join(" ")}</span>
      </details>
      <p>
        A Drum Set write changed them. After going back to stock 1.02 they can't be put back (stock has no monitor),
        so put them back first, while the unit runs V2.07.
      </p>
      {props.backupOk === false ? (
        <>
          <p>
            <b>Putting them back needs this unit's own complete ROM backup</b> (Backup & restore, made before the Drum Set was
            written), and this browser has none. {props.backupNote ?? ""} If it is on another computer or in a folder,
            import it in Backup & restore, then use Restore → Factory sound ROM there.
          </p>
          <p>
            Going back to stock 1.02 stays locked until the sounds are back: stock 1.02 can't put them back, so the
            unit would keep them. Until then the unit can stay on V2.07 (stock 1.02 with the memory monitor added).
          </p>
        </>
      ) : (
        <p>
          <button class="link" onClick={props.goRestore}>
            Restore → Factory sound ROM
          </button>{" "}
          puts them back from this unit's ROM backup. Then check again.
        </p>
      )}
    </>
  );
}
