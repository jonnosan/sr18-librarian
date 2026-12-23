/**
 * Restore (mockup "Library · Restore · Recovery"):
 * - **My user-memory backup .syx**: a SEND OUT MIDI dump (captured in this session, kept in this browser, or a
 *   file chosen) checked as the unit's own restore would (`restoreImage`: header, packets, end count, a file system
 *   the unit keeps whole) and anything else refused, then written into the serial flash and read back (`restore`).
 *   Untested on a unit (V11; claim `restore.user-memory` in src/tested.ts).
 * - **Factory sound ROM**: `factoryRom` reports the sectors that differ from the ROM backup, then (on "go") puts
 *   them back, journalled; a stop is run again from the report. The foreign-dump guard refuses a backup that is not
 *   this unit's.
 */
import { PLAYING } from "../write/panel";
import { useEffect, useRef, useState } from "preact/hooks";
import type { CapturedDump } from "../core/capture";
import { dumpSyx } from "../core/capture";
import { BASS, KIT, PATTERN, SETUP, SONG, captureFiles, parseKey } from "../formats/sr18file";
import { DumpReader, type Stores } from "../rom/dumpstore";
import { OpfsStore } from "../rom/opfs";
import { safetyCopy, safetyText, type Safety } from "../rom/sums";
import { ForeignDump, factoryRom } from "../write/install";
import { InstallJournal } from "../write/journal";
import { restore, restoreImage } from "../write/restore";
import { WriteStopped } from "../write/sector";
import { DEFAULT_STUB, SECTOR, WriteError, loadWriter, running, type Stub } from "../write/stub";
import { DEMO_BACKUP_REFUSED, isDemoBackup, savedBuilds } from "./bankflow";
import type { Connection } from "./connection";
import { yieldToPage } from "./guards";
import { markSoundsChanged } from "./romMarks";
import { Bar, DemoAfterWrite, StubChoice, hx7, sectorEta, useWriteGuards } from "./WriteParts";
import { Untested } from "./Untested";

export const FACTORY_JOURNAL = "factory-journal.json";

type Source = { kind: "captured" } | { kind: "saved"; name: string } | { kind: "file"; name: string; bytes: Uint8Array };

interface Checked {
  name: string;
  syx: Uint8Array;
  blocks: number;
  summary: string;
}

/** What a user-memory image holds, in words. */
function contents(syx: Uint8Array): string {
  const files = [...captureFiles(syx).keys()].map(parseKey);
  const n = (t: number) => files.filter(([type]) => type === t).length;
  const parts = [
    [n(PATTERN), "pattern"],
    [n(SONG), "song"],
    [n(KIT), "Drum Set"],
    [n(BASS), "bass program"],
  ]
    .filter(([k]) => k)
    .map(([k, w]) => `${k} ${w}${k === 1 ? "" : "s"}`);
  if (n(SETUP)) parts.push("the Setup");
  return parts.length ? `contains ${parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0]}` : "contains nothing";
}

/** Refuses anything that is not a restore the unit would take whole. */
export function checkUserBackup(name: string, syx: Uint8Array): Checked | { refused: string; detail?: string } {
  try {
    const { blocks } = restoreImage(syx);
    return { name, syx, blocks, summary: contents(syx) };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return {
      refused: `${name} isn't a saved copy of an SR-18's patterns & songs (a SEND OUT MIDI .syx), so nothing is written from it.`,
      detail: e instanceof WriteError ? why : `not an SR-18 user-memory backup (${why})`,
    };
  }
}

type UserRun =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "writing"; done: number; total: number }
  | { phase: "done"; name: string }
  | { phase: "failed" | "refused"; message: string };

type FactoryRun =
  | { phase: "idle" }
  | { phase: "comparing"; n: number; of: number }
  | { phase: "report"; bad: number[] }
  | { phase: "writing"; k: number; of: number; sector: number; verified: number | null; eta: string }
  | { phase: "done"; count: number }
  | { phase: "stopped" | "failed"; message: string; part: number[] }
  | { phase: "refused"; message: string; sectors?: number[] };

export function RestoreView(props: {
  conn: Connection | null;
  stores: Stores;
  label: string;
  dumpsChanged: number;
  captured: CapturedDump | null;
  onRunning?: (on: boolean) => void;
  goBackup?: () => void;
  goRecovery?: () => void;
}) {
  const { conn, stores, label } = props;
  const store = stores.open(label);
  const demo = conn?.kind === "demo";
  const guards = useWriteGuards();
  const [saved, setSaved] = useState<string[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [checked, setChecked] = useState<Checked | { refused: string; detail?: string } | null>(null);
  const [userOk, setUserOk] = useState(false);
  const [unplugged, setUnplugged] = useState(false);
  const [unpluggedRom, setUnpluggedRom] = useState(false);
  const [user, setUser] = useState<UserRun>({ phase: "idle" });
  const [safety, setSafety] = useState<Safety | null>(null);
  const [stub, setStub] = useState<Stub>(DEFAULT_STUB);
  const [factory, setFactory] = useState<FactoryRun>({ phase: "idle" });
  const [stopped, setStopped] = useState<{ started: string; part: number[] } | null>(null);
  const [rescan, setRescan] = useState(0);
  const stopRef = useRef(false);
  const busy = user.phase === "checking" || user.phase === "writing" || factory.phase === "comparing" || factory.phase === "writing";

  useEffect(() => {
    props.onRunning?.(busy);
  }, [busy]);
  useEffect(() => () => props.onRunning?.(false), []);

  useEffect(() => {
    let live = true;
    (async () => {
      const names = (await store.exists()) ? await store.list() : [];
      const s = await safetyCopy(store).catch((e) => ({ ok: false, reason: "checksums", note: String(e) }) as Safety);
      const j = new InstallJournal(store, FACTORY_JOURNAL);
      const st = await j.load().catch(() => null);
      if (!live) return;
      setSaved(names.filter((n) => /^sr18-user-memory-.*\.syx$/.test(n)).sort().reverse());
      setSafety(s);
      setStopped(st && !st.finished ? { started: st.started, part: j.partWritten() } : null);
    })();
    return () => {
      live = false;
    };
  }, [stores, label, props.dumpsChanged, props.captured, rescan]);

  // The chosen backup, checked as soon as it is chosen.
  useEffect(() => {
    let live = true;
    setChecked(null);
    setUserOk(false);
    if (!source) return;
    (async () => {
      let name = "";
      let syx: Uint8Array | null = null;
      if (source.kind === "captured" && props.captured) {
        name = `the backup captured ${props.captured.at.toLocaleString()}`;
        syx = dumpSyx(props.captured);
      } else if (source.kind === "saved") {
        name = source.name;
        syx = await store.read(source.name);
      } else if (source.kind === "file") {
        name = source.name;
        syx = source.bytes;
      }
      if (live && syx) setChecked(checkUserBackup(name, syx));
    })();
    return () => {
      live = false;
    };
  }, [source]);

  async function unitStopped(): Promise<string | null> {
    if (!conn) return "Choose a unit first.";
    const ping = await conn.unit.pingState();
    if (ping.state !== "ok") return "The unit does not answer with the V2.07 monitor: it needs V2.07 (Firmware) and the cables both ways (Check unit).";
    if (await running(conn.unit)) return `${PLAYING}, then try again.`;
    return null;
  }

  async function writeUser() {
    if (!conn || !checked || "refused" in checked) return;
    if (!(await guards.start())) {
      setUser({ phase: "refused", message: "Something else is using the unit (on this page or in another tab). Let it finish first." });
      return;
    }
    try {
      setUser({ phase: "checking" });
      const why = await unitStopped();
      if (why) {
        setUser({ phase: "refused", message: `Nothing written: ${why}` });
        return;
      }
      setUser({ phase: "writing", done: 0, total: 1 });
      await restore(conn.unit, checked.syx, {
        progress: async (done, total) => {
          setUser({ phase: "writing", done, total });
          await yieldToPage();
        },
      });
      setUser({ phase: "done", name: checked.name });
    } catch (e) {
      setUser({ phase: "failed", message: `${e instanceof Error ? e.message : String(e)} Run it again: the whole user memory is rewritten each time.` });
    } finally {
      guards.stop();
    }
  }

  async function runFactory(go: boolean) {
    if (!conn) return;
    stopRef.current = false;
    if (!(await guards.start())) {
      setFactory({ phase: "refused", message: "Something else is using the unit (on this page or in another tab). Let it finish first." });
      return;
    }
    const doneSecs: number[] = [];
    let t0 = performance.now();
    let verified: number | null = null;
    let journal: InstallJournal | null = null;
    try {
      const gate = await safetyCopy(store);
      setSafety(gate);
      if (!gate.ok) {
        setFactory({ phase: "refused", message: `Nothing compared: ${safetyText(gate)}` });
        return;
      }
      const reader = await DumpReader.open(store);
      if (conn.kind !== "demo" && (await isDemoBackup(reader.read))) {
        setFactory({ phase: "refused", message: DEMO_BACKUP_REFUSED });
        return;
      }
      const why = await unitStopped();
      if (why) {
        setFactory({ phase: "refused", message: `Nothing written: ${why}` });
        return;
      }
      setFactory({ phase: "comparing", n: 0, of: 252 });
      const was = (await savedBuilds(store, reader.read)).map((b) => b.up);
      let images: [number, Uint8Array][] = [];
      if (go) {
        // The journal names the sectors to put back and the backup's bytes for each, before the first erase.
        await loadWriter(conn.unit, stub);
        const report = factory.phase === "report" ? factory.bad : [];
        images = await Promise.all(report.map(async (s) => [s, await reader.read(s, SECTOR)] as [number, Uint8Array]));
        journal = new InstallJournal(store, FACTORY_JOURNAL);
        await journal.begin(images, stub.version);
      }
      const j = journal;
      // Sectors a journal of this unit (this put-back's, or an install's) saw erased and never verified: finished
      // from the backup whatever a piece holds, instead of being taken for another unit's.
      const install = new InstallJournal(store);
      await install.load().catch(() => null);
      const allow = [...new Set([...(journal?.partWritten() ?? []), ...(install.state?.finished ? [] : install.partWritten())])];
      const unitNow = conn.unit;
      // Putting sectors back writes the sound ROM: going back to stock waits for a check that finds it all factory.
      if (go) markSoundsChanged(conn, props.label);
      const bad = await factoryRom(conn.unit, reader.read, {
        go,
        stub,
        was,
        allow,
        journal: j
          ? async (n) => {
              await j.note(n);
              if (n.state === "erasing") t0 = performance.now();
              else {
                verified = n.sector;
                doneSecs.push((performance.now() - t0) / 1000);
              }
            }
          : undefined,
        shouldStop: () => stopRef.current,
        progress: async (e) => {
          if (e.kind === "scan") {
            const n = (e.sector - 0x80000) / SECTOR + 1;
            if (n % 4 === 0 || n === e.of) setFactory({ phase: "comparing", n, of: e.of });
          } else if (e.kind === "sector") {
            if (await running(unitNow)) throw new WriteError("the unit started playing. Press STOP on it, then put them back again (the sector before this one was verified; the next was not started).");
            setFactory({ phase: "writing", k: e.k, of: e.of, sector: e.sector, verified, eta: sectorEta(e.of - e.k + 1, doneSecs, demo) });
          } else {
            setFactory((cur) => (cur.phase === "writing" ? { ...cur, verified, eta: sectorEta(cur.of - cur.k + 1, doneSecs, demo) } : cur));
          }
          await yieldToPage();
        },
      });
      if (go) {
        await journal?.finish();
        setFactory({ phase: "done", count: bad.length });
      } else setFactory({ phase: "report", bad });
    } catch (e) {
      const part = journal?.partWritten() ?? [];
      if (e instanceof ForeignDump) {
        setFactory({
          phase: "refused",
          sectors: e.sectors,
          message: `Nothing written: ${e.sectors.length} sector(s) differ from the backup and from every build this browser knows. The backup may be another unit's; putting them "back" from it would write its bytes into this unit.`,
        });
      } else if (e instanceof WriteStopped) setFactory({ phase: "stopped", message: "Stopped.", part });
      else setFactory({ phase: "failed", message: e instanceof Error ? e.message : String(e), part });
    } finally {
      guards.stop();
      if (store instanceof OpfsStore) await store.release().catch(() => undefined);
      setRescan((n) => n + 1);
    }
  }

  const refused = checked && "refused" in checked ? checked.refused : null;
  const refusedDetail = checked && "refused" in checked ? (checked.detail ?? null) : null;
  const good = checked && !("refused" in checked) ? checked : null;

  return (
    <>
      <section class="card">
        <h2>
          Restore my patterns &amp; songs (user memory) <Untested claim="restore.user-memory" />
        </h2>
        <p>
          Writes a saved copy of the unit's user memory (a SEND OUT MIDI .syx) back into the unit, replacing every user
          pattern, song and Drum Set there, then reads it back to check it. The unit loads it at the next power-on.
        </p>
        <div class="choices">
          {props.captured?.complete && (
            <label class="check">
              <input type="radio" name="usersrc" checked={source?.kind === "captured"} disabled={busy} onChange={() => setSource({ kind: "captured" })} />
              The one captured in this session ({props.captured.at.toLocaleString()}, {props.captured.packets} packets)
            </label>
          )}
          {saved.map((n) => (
            <label class="check" key={n}>
              <input
                type="radio"
                name="usersrc"
                checked={source?.kind === "saved" && source.name === n}
                disabled={busy}
                onChange={() => setSource({ kind: "saved", name: n })}
              />
              Kept in this browser: <span class="mono">{n}</span>
            </label>
          ))}
          <label class="check">
            Or choose a .syx file:{" "}
            <input
              type="file"
              accept=".syx,application/octet-stream"
              aria-label="User-memory backup file"
              disabled={busy}
              onChange={async (e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                if (f) setSource({ kind: "file", name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
              }}
            />
          </label>
        </div>
        {refused && (
          <p class="bad" title={refusedDetail ?? undefined}>
            ✗ {refused}
          </p>
        )}
        {good && (
          <>
            <p class="ok">
              ✓ {good.name} {good.summary} ({good.blocks} blocks). The unit would take it whole.
            </p>
            <label class="check">
              <input type="checkbox" checked={userOk} disabled={busy} onChange={(e) => setUserOk((e.target as HTMLInputElement).checked)} />
              Replace ALL user memory on the unit with it
            </label>
            <label class="check">
              <input type="checkbox" checked={unplugged} disabled={busy} onChange={(e) => setUnplugged((e.target as HTMLInputElement).checked)} />
              Every other MIDI source is unplugged from the SR-18, and the unit is stopped
            </label>
            <div class="row">
              <button class="primary" disabled={!conn || !userOk || !unplugged || busy} onClick={writeUser}>
                Write it to the SR-18
              </button>
            </div>
          </>
        )}
        {user.phase === "checking" && <p class="busy">Checking the unit…</p>}
        {user.phase === "writing" && (
          <p class="stats">
            User memory <Bar done={user.done} total={user.total} /> {Math.round((100 * user.done) / Math.max(user.total, 1))}% (written, then read back)
          </p>
        )}
        {(user.phase === "failed" || user.phase === "refused") && <p class="bad">✗ {user.message}</p>}
        {user.phase === "done" && (
          <>
            <p class="ok">✓ Written and read back. Power-cycle the SR-18 to load it.</p>
            {conn?.sim && <DemoUserMemory conn={conn} />}
          </>
        )}
      </section>

      <section class="card">
        <h2>Factory sound ROM</h2>
        <p>
          Compares the unit's 252 sound-ROM sectors with your ROM backup (each hashed on the unit), then rewrites the ones
          that differ: a bank's samples come off and the factory sounds come back. A stop can be resumed: run it again.
        </p>
        <dl class="facts">
          <dt>ROM backup</dt>
          <dd>
            {safety === null ? (
              "checking…"
            ) : (
              <span class={safety.ok ? "ok" : "bad"}>
                {safety.ok ? "✓ " : "✗ "}
                {safetyText(safety)}
              </span>
            )}{" "}
            {safety && !safety.ok && props.goBackup && (
              <button class="link" onClick={props.goBackup}>
                → the ROM backup, above
              </button>
            )}
          </dd>
        </dl>
        {stopped && factory.phase === "idle" && (
          <p class="warn">
            ! A factory restore stopped part-way ({new Date(stopped.started).toLocaleString()})
            {stopped.part.length ? `: sector ${stopped.part.map(hx7).join(", ")} may be part-written` : ""}. Compare again,
            then put them back: it carries on.
          </p>
        )}
        <details class="more">
          <summary>Advanced: the flash writer</summary>
          <StubChoice stub={stub} setStub={setStub} disabled={busy} />
        </details>
        <div class="row">
          <button disabled={!conn || !safety?.ok || busy} onClick={() => runFactory(false)}>
            Compare with my backup
          </button>
        </div>
        {factory.phase === "comparing" && (
          <p class="stats">
            Comparing <Bar done={factory.n} total={factory.of} /> {factory.n} / {factory.of} sectors
          </p>
        )}
        {factory.phase === "report" &&
          (factory.bad.length ? (
            <>
              <p>
                <b>
                  {factory.bad.length} sector{factory.bad.length === 1 ? " differs" : "s differ"} from your backup
                </b>{" "}
                (about {factory.bad.length * 2}–{factory.bad.length * 3} min to put back):
              </p>
              <p class="mono small">{factory.bad.map(hx7).join(" ")}</p>
              <label class="check">
                <input type="checkbox" checked={unpluggedRom} disabled={busy} onChange={(e) => setUnpluggedRom((e.target as HTMLInputElement).checked)} />
                Every other MIDI source is unplugged from the SR-18, and it stays stopped
              </label>
              <div class="row">
                <button class="primary" disabled={!unpluggedRom || busy} onClick={() => runFactory(true)}>
                  Put back the factory sectors
                </button>
              </div>
            </>
          ) : (
            <p class="ok">✓ The unit's sound ROM matches your backup: nothing to put back.</p>
          ))}
        {factory.phase === "writing" && (
          <>
            <p class="stats">
              Sound ROM <Bar done={factory.k - 1} total={factory.of} /> {factory.k - 1} / {factory.of} sectors{" "}
              {factory.verified !== null && <span class="ok">{hx7(factory.verified)} verified ✓</span>} {factory.eta}
            </p>
            <p class="warn">Do not play the unit or send it MIDI. A stop can be resumed: run it again.</p>
            <button onClick={() => (stopRef.current = true)}>Stop</button>
          </>
        )}
        {factory.phase === "done" && (
          <>
            <p class="ok">
              ✓ {factory.count} sector{factory.count === 1 ? "" : "s"} put back. Power-cycle the SR-18: the factory sounds play
              after it.
            </p>
            {conn?.sim && <DemoAfterWrite conn={conn} />}
          </>
        )}
        {(factory.phase === "stopped" || factory.phase === "failed") && (
          <p class={factory.phase === "failed" ? "bad" : "warn"}>
            {factory.phase === "failed" ? `✗ ${factory.message}` : "! Stopped."}{" "}
            {factory.part.length ? `Sector ${factory.part.map(hx7).join(", ")} may be part-written. ` : ""}Compare again and put
            them back to carry on; if the unit says "assert" at boot, rebuild that sector in{" "}
            <button class="link" onClick={props.goRecovery}>
              Recovery
            </button>
            .
          </p>
        )}
        {factory.phase === "refused" && (
          <>
            <p class="bad">✗ {factory.message}</p>
            {factory.sectors && <p class="mono small">{factory.sectors.slice(0, 32).map(hx7).join(" ")}</p>}
          </>
        )}
      </section>
    </>
  );
}

/** The Demo unit's user memory after a restore: what it mounts at its next power-on. */
function DemoUserMemory({ conn }: { conn: Connection }) {
  const [text, setText] = useState<string | null>(null);
  const sim = conn.sim;
  if (!sim) return null;
  return (
    <div class="row">
      <button
        onClick={() => {
          sim.powerCycle();
          const files = sim.userFiles();
          setText(`The Demo unit mounted ${files.size} user file${files.size === 1 ? "" : "s"} at power-on.`);
        }}
      >
        Demo: power-cycle the unit
      </button>
      {text && <span>{text}</span>}
    </div>
  );
}

