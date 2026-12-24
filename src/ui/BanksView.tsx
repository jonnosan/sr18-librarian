/**
 * Step 4: a user Drum Set from your own samples (mockup "4. Banks").
 *
 * 4a. Pads: the unit's twelve pads as they are laid out (PanelFace's PadGrid), with a DRUM / PERC switch: 24 drop
 *     targets in all. A file can be dragged from pad to pad (or moved with "move to"). A 16-bit PCM WAV goes in as it
 *     is; anything else can be converted in this browser to 22050 Hz mono (WebAudio, NOT parity-checked).
 * 4b. Plan and impact: best fit from the ROM backup, a per-pad override (pins kept), the sectors and the time, and
 *     every factory sound and kit that changes.
 * 4c. Before writing: the ROM backup passes its checks and its sound directory is the unit's; a user-memory backup
 *     captured in this session, or an explicit skip; the unit on V2.07 and stopped; no other MIDI source; ERASE typed.
 * 4d. Writing: the sound-ROM sectors (journalled: a stop is run again from where it was), then the user memory, then
 *     power-cycle. The unit's Web Lock is held from the first check to the end.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CapturedDump } from "../core/capture";
import { dumpSyx } from "../core/capture";
import { toMono22k } from "../formats/wavread";
import { buildBank, BankError, PADS, type BankBuild } from "../plan/bank";
import { impact as impactOf, type Impact } from "../plan/impact";
import { DumpReader, type Stores } from "../rom/dumpstore";
import { OpfsStore } from "../rom/opfs";
import { SoundRom, sampleUsers, type Sample } from "../rom/soundrom";
import { safetyCopy, safetyText, type Safety } from "../rom/sums";
import { ForeignDump, install, planInstall, uploadSet } from "../write/install";
import { InstallJournal, buildSha, type JournalState } from "../write/journal";
import { restore } from "../write/restore";
import { WriteStopped } from "../write/sector";
import { DEFAULT_STUB, TOC_SECTOR, WriteError, running, type Stub } from "../write/stub";
import { PadFace, PadGrid } from "./PanelFace";
import { padName } from "./panelLayout";
import {
  DEMO_BACKUP_REFUSED,
  padBank,
  checkUnit,
  isDemoBackup,
  kb,
  kitLabel,
  padEntry,
  saveBuild,
  savedBuilds,
  secs,
  setName,
  otherRate,
  type PadEntry,
  type SavedBuild,
  type UnitReady,
} from "./bankflow";
import { CaptureCard, captureName } from "./CaptureCard";
import { SectorAddresses, sectorsWords, sectorWords } from "./RecoveryView";
import type { Connection } from "./connection";
import { download } from "./download";
import { yieldToPage } from "./guards";
import { markSoundsChanged } from "./romMarks";
import { Bar, DemoAfterWrite, ReadyLine, StubChoice, hx7, sectorEta, useWriteGuards, type PadCheck } from "./WriteParts";
import { IfUntested, Untested } from "./Untested";

/** What a write takes: a build's files and what the page says about it. */
interface Job {
  label: string;
  files: Map<string, Uint8Array>;
  kit: number;
  name: string;
  sectors: number;
  pads: PadCheck[];
}

function jobOf(b: BankBuild): Job {
  return {
    label: "bank",
    files: b.files,
    kit: b.plan.kit,
    name: b.plan.name,
    sectors: b.plan.sectors.length,
    pads: b.plan.pads.map((p) => ({ pad: p.pad, host: p.host, slot: p.slot, wav: b.files.get(p.file) as Uint8Array })),
  };
}

function jobOfSaved(s: SavedBuild): Job | null {
  try {
    const j = JSON.parse(new TextDecoder().decode(s.files.get("bank.json"))) as {
      kit: number;
      name: string;
      sectors: string[];
      pads: { pad: number; host: string; slot: string; file: string }[];
    };
    return {
      label: s.file,
      files: s.files,
      kit: j.kit,
      name: j.name,
      sectors: j.sectors.length,
      pads: j.pads.map((p) => ({ pad: p.pad, host: p.host, slot: p.slot, wav: s.files.get(p.file) as Uint8Array })),
    };
  } catch {
    return null;
  }
}

interface Planned {
  build: BankBuild;
  impact: Impact;
  samples: Sample[];
  users: Map<string, string[]>;
  keep: Set<string>;
}

type Run =
  | { phase: "idle" }
  | { phase: "preparing"; what: string }
  | { phase: "scan"; n: number; of: number }
  | { phase: "rom"; k: number; of: number; sector: number; verified: number | null; eta: string }
  | { phase: "user"; done: number; total: number }
  | { phase: "done"; job: Job; written: number }
  | { phase: "stopped" | "failed"; message: string; part: number[] }
  | { phase: "refused"; message: string; sectors?: number[] };

const ACTIVE = new Set(["preparing", "scan", "rom", "user"]);

class Refusal extends Error {}

/** RestoreView's put-back journal (named here too, so the two views don't import each other). */
const FACTORY_JOURNAL_NAME = "factory-journal.json";

/** Checked before each sector and before the user memory: the sequencer must stay stopped for the whole write. */
const PLAYING_MID_WRITE =
  "the unit started playing. Press STOP on it, then run it again (the sector before this one was verified; the next was not started).";

/** "DRUM pad 1 (Kick)", "PERC pad 4 (on the HiHat pad)": the printed names are the DRUM bank's. */
export function padText(pad: number): string {
  const { bank, n } = padBank(pad);
  return bank === "DRUM" ? `DRUM pad ${n} (${padName(n)})` : `PERC pad ${n} (on the ${padName(n)} pad)`;
}

/** A build's file ("03_kick.wav": pad 3) as the pad and the user's own file name. */
function buildFileText(file: string, pads: Map<number, PadEntry>): string {
  const m = /^(\d\d)_/.exec(file);
  const pad = m ? Number(m[1]) : NaN;
  const e = pads.get(pad);
  return e ? `${e.name} (${kb(e.bytes.length)}, ${padText(pad)})` : file;
}

/** A pad's file name as the build will carry it: a .wav name without folders. */
function wavName(name: string): string {
  const base = name.split(/[\\/]/).pop() || "sample";
  return /\.wav$/i.test(base) ? base : base.replace(/\.[^.]*$/, "") + ".wav";
}

async function fileBytes(f: File): Promise<Uint8Array> {
  return new Uint8Array(await f.arrayBuffer());
}

export function BanksView(props: {
  conn: Connection | null;
  stores: Stores;
  label: string;
  dumpsChanged: number;
  captured: CapturedDump | null;
  onCaptured: (d: CapturedDump) => void;
  onRunning?: (on: boolean) => void;
  goBackup?: () => void;
  /** Recovery, with the sector a stopped write names (if one). */
  goRecovery?: (sector?: number) => void;
  /** Restore (to put user memory back after a write). */
  goRestore?: () => void;
}) {
  const { conn, stores, label } = props;
  const demo = conn?.kind === "demo";
  const [pads, setPads] = useState<Map<number, PadEntry>>(new Map());
  const [padNote, setPadNote] = useState<string | null>(null);
  const [converting, setConverting] = useState<number[]>([]);
  /** Which pad bank the grid shows. */
  const [bank, setBank] = useState<"DRUM" | "PERC">("DRUM");
  /** A pad being dragged to another (its number). */
  const dragFrom = useRef<number | null>(null);
  const [kit, setKit] = useState(0);
  const [name, setNameRaw] = useState("BANK");
  const [pins, setPins] = useState<Map<number, string>>(new Map());
  const [planned, setPlanned] = useState<Planned | null>(null);
  const [planNote, setPlanNote] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const [changing, setChanging] = useState<number | null>(null);
  const [showAll, setShowAll] = useState<{ sounds: boolean; kits: boolean }>({ sounds: false, kits: false });
  const [safety, setSafety] = useState<Safety | null>(null);
  const [stub, setStub] = useState<Stub>(DEFAULT_STUB);
  const [ready, setReady] = useState<UnitReady | null>(null);
  const [checking, setChecking] = useState(false);
  const [skipBackup, setSkipBackup] = useState(false);
  const [unplugged, setUnplugged] = useState(false);
  const [erase, setErase] = useState("");
  const [run, setRun] = useState<Run>({ phase: "idle" });
  const [resume, setResume] = useState<{ journal: JournalState; job: Job | null } | null>(null);
  const [rescan, setRescan] = useState(0);
  const stopRef = useRef(false);
  const guards = useWriteGuards();
  const readerRef = useRef<{ key: string; reader: DumpReader } | null>(null);
  const active = ACTIVE.has(run.phase);
  const store = stores.open(label);

  useEffect(() => {
    props.onRunning?.(active);
  }, [active]);
  useEffect(() => () => props.onRunning?.(false), []);

  async function reader(): Promise<DumpReader> {
    const key = `${label}#${props.dumpsChanged}`;
    if (readerRef.current?.key === key) return readerRef.current.reader;
    const r = await DumpReader.open(store);
    readerRef.current = { key, reader: r };
    return r;
  }
  async function release() {
    if (store instanceof OpfsStore) await store.release().catch(() => undefined);
  }

  // The backup's state, and a write that stopped part-way (its journal) with the build it was writing.
  useEffect(() => {
    let live = true;
    setSafety(null);
    readerRef.current = null;
    (async () => {
      const s = await safetyCopy(store).catch((e) => ({ ok: false, reason: "checksums", note: String(e) }) as Safety);
      if (!live) return;
      setSafety(s);
      const journal = new InstallJournal(store);
      const st = await journal.load().catch(() => null);
      if (!st || (st.finished && st.restored !== null && st.restored !== undefined)) {
        if (live) setResume(null);
        return;
      }
      let job: Job | null = null;
      try {
        const r = await reader();
        const b = (await savedBuilds(store, r.read)).find((x) => x.sha === st.build);
        job = b ? jobOfSaved(b) : null;
      } catch {
        job = null;
      }
      await release();
      if (live) setResume({ journal: st, job });
    })();
    return () => {
      live = false;
    };
  }, [stores, label, props.dumpsChanged, rescan]);
  const connRef = useRef(conn);
  connRef.current = conn;
  useEffect(() => {
    setReady(null);
  }, [conn, stub]);

  // -- 4a: pads
  function putFiles(start: number, files: File[]) {
    setPadNote(null);
    void (async () => {
      const next = new Map(pads);
      const free: number[] = [];
      for (let p = start; p <= PADS && free.length < files.length; p++) if (p === start || !next.has(p)) free.push(p);
      const sorted = [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      if (files.length > free.length) setPadNote(`${files.length - free.length} file(s) left out: no empty pad left after pad ${start}.`);
      for (const [i, f] of sorted.slice(0, free.length).entries()) {
        const p = free[i] as number;
        next.set(p, padEntry(wavName(f.name), await fileBytes(f)));
        dropPin(p);
      }
      setPads(next);
    })();
  }
  function dropPin(p: number) {
    setPins((m) => {
      if (!m.has(p)) return m;
      const n = new Map(m);
      n.delete(p);
      return n;
    });
  }
  /** Move a pad's file to another pad; a file already there swaps places with it. */
  function movePad(from: number, to: number) {
    if (from === to || !pads.has(from)) return;
    const next = new Map(pads);
    const a = next.get(from) as PadEntry;
    const b = next.get(to);
    next.set(to, a);
    if (b) next.set(from, b);
    else next.delete(from);
    setPads(next);
    dropPin(from);
    dropPin(to);
  }
  function removePad(p: number) {
    const next = new Map(pads);
    next.delete(p);
    setPads(next);
    dropPin(p);
  }
  async function convert(which: number[]) {
    setPadNote(null);
    setConverting(which);
    const next = new Map(pads);
    const failed: string[] = [];
    for (const p of which) {
      const e = next.get(p);
      if (!e) continue;
      try {
        const wav = await toMono22k(e.original);
        next.set(p, padEntry(wavName(e.name), wav, e.original, true));
        dropPin(p);
      } catch {
        failed.push(`${e.name} (${padText(p)}) isn't audio this browser can read: take it off`);
        next.set(p, { ...e, unreadable: true });
      }
    }
    setPads(next);
    setConverting([]);
    if (failed.length) setPadNote(`Not converted: ${failed.join("; ")}.`);
  }
  function undoConvert(p: number) {
    const e = pads.get(p);
    if (!e) return;
    const next = new Map(pads);
    next.set(p, padEntry(e.name, e.original));
    setPads(next);
    dropPin(p);
  }

  // -- 4b: the plan, made again whenever the pads, the Drum Set or a pin change
  useEffect(() => {
    let live = true;
    setPlanNote(null);
    if (!pads.size) {
      setPlanned(null);
      return;
    }
    const bad = [...pads].filter(([, e]) => e.problem);
    if (bad.length) {
      setPlanned(null);
      const fixable = bad.some(([, e]) => !e.unreadable);
      setPlanNote(
        `Not planned: ${bad.map(([p, e]) => `${padText(p)} has ${e.name}, ${e.problem}`).join("; ")}. ${fixable ? "Convert it to 22 kHz mono, or take it off." : "Take it off."}`,
      );
      return;
    }
    setPlanning(true);
    const t = setTimeout(async () => {
      try {
        const r = await reader().catch(() => {
          throw new Refusal("No ROM backup in this browser: the plan is made from it. Make one in Backup & restore.");
        });
        const srcs = new Map([...pads].map(([p, e]) => [p, { source: `pads/${e.name}`, bytes: e.bytes }]));
        const build = await buildBank(r.read, srcs, { kit, name: name || "BANK", override: pins }, "bank");
        const rom = new SoundRom(r.read);
        const sounds = await rom.sounds(true);
        const samples = await rom.samples();
        const users = await sampleUsers(rom, sounds);
        const byName = new Map(sounds.map((s) => [s.name, s.sampleIds]));
        const keep = new Set([...(byName.get(build.plan.filler) ?? []), ...(byName.get(build.plan.bass) ?? [])]);
        if (live) setPlanned({ build, impact: impactOf(build.plan, users), samples, users, keep });
      } catch (e) {
        if (!live) return;
        setPlanned(null);
        if (e instanceof BankError && e.message.startsWith("no factory slot big enough")) {
          // In owners' words: which file, how big, and the largest factory sample there is to replace.
          let largest = 0;
          try {
            largest = Math.max(0, ...(await new SoundRom((await reader()).read).samples()).map((x) => x.length));
          } catch {
            largest = 0;
          }
          if (!live) return;
          const names = [...e.message.matchAll(/(\d\d_\S+?\.wav) \(\d+ B\)/gi)].map((m) => buildFileText(m[1] as string, pads));
          setPlanNote(
            `Too big to fit: ${names.join(", ") || "a file"}. ${largest ? `The largest factory sample a file can replace is ${kb(largest)}. ` : ""}` +
              "Shorten the file (or convert it to 22 kHz mono, which halves a 44.1 kHz one), or use fewer or shorter files.",
          );
        } else setPlanNote(e instanceof Refusal || e instanceof BankError ? e.message : `Not planned: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        await release();
        if (live) setPlanning(false);
      }
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [pads, kit, name, pins, label, props.dumpsChanged]);

  const job: Job | null = resume ? resume.job : planned ? jobOf(planned.build) : null;

  // -- 4c: the unit, before writing
  async function check(): Promise<UnitReady | null> {
    if (!conn || !job) return null;
    setChecking(true);
    try {
      const r = await reader();
      if (conn.kind !== "demo" && (await isDemoBackup(r.read))) {
        const got: UnitReady = { ok: false, monitor: false, running: null, toc: null, note: DEMO_BACKUP_REFUSED };
        setReady(got);
        return got;
      }
      const mine = (await planInstall(r.read, uploadSet(job.label, job.files))).sectors.filter(([s]) => s === TOC_SECTOR).map(([, img]) => img);
      const earlier = (await savedBuilds(store, r.read)).flatMap((b) => b.sectors.filter(([s]) => s === TOC_SECTOR).map(([, img]) => img));
      const got = await checkUnit(conn.unit, r.read, stub, { mine, earlier, journal: resume?.journal ?? null });
      if (connRef.current !== conn) return null; // the unit was changed meanwhile: this answer is not its
      setReady(got);
      return got;
    } catch (e) {
      const got: UnitReady = { ok: false, monitor: false, running: null, toc: null, note: `The check stopped: ${e instanceof Error ? e.message : String(e)}` };
      setReady(got);
      return got;
    } finally {
      await release();
      setChecking(false);
    }
  }

  const backupOk = (props.captured?.complete ?? false) || skipBackup;
  const canWrite =
    !!conn && !!job && safety?.ok === true && backupOk && ready?.ok === true && unplugged && erase.trim() === "ERASE" && !active && !checking;

  // -- 4d: the write
  async function write() {
    if (!conn || !job || !canWrite) return;
    stopRef.current = false;
    if (!(await guards.start())) {
      setRun({ phase: "refused", message: "Something else is using the unit: a backup, a read or a firmware send on this page, or another tab of it. Let it finish (or close that tab) first." });
      return;
    }
    const doneSecs: number[] = [];
    let sectorT0 = performance.now();
    let verified: number | null = null;
    let journal: InstallJournal | null = null;
    try {
      setRun({ phase: "preparing", what: "Checking the ROM backup…" });
      const gate = await safetyCopy(store);
      if (!gate.ok) throw new Refusal(`Nothing written: ${safetyText(gate)}`);
      const r = await reader();
      if (conn.kind !== "demo" && (await isDemoBackup(r.read))) throw new Refusal(DEMO_BACKUP_REFUSED);
      const up = uploadSet(job.label, job.files);
      const { sectors } = await planInstall(r.read, up);
      const sha = await buildSha(sectors);
      const saved = await savedBuilds(store, r.read);
      setRun({ phase: "preparing", what: "Checking the unit…" });
      const unit = await checkUnit(conn.unit, r.read, stub, {
        mine: sectors.filter(([s]) => s === TOC_SECTOR).map(([, i]) => i),
        earlier: saved.flatMap((b) => b.sectors.filter(([s]) => s === TOC_SECTOR).map(([, i]) => i)),
        journal: resume?.journal ?? null,
      });
      setReady(unit);
      if (!unit.ok) throw new Refusal(`Nothing written: ${unit.note}`);
      await saveBuild(store, sha, job.files);
      journal = new InstallJournal(store);
      const old = await journal.load();
      const romDone = !!old && old.build === sha && !!old.finished && !old.restored;
      if (!romDone) {
        await journal.begin(sectors, stub.version);
        const j = journal;
        const unitNow = conn.unit;
        const fj = new InstallJournal(store, FACTORY_JOURNAL_NAME);
        const factoryPart = (await fj.load().catch(() => null))?.finished ? [] : fj.partWritten();
        // From the first erase the sound ROM is no longer factory: going back to stock waits for a check that says so.
        markSoundsChanged(conn, props.label);
        await install(conn.unit, r.read, up, {
          stub,
          was: saved.filter((b) => b.sha !== sha).map((b) => b.up),
          // Sectors this journal saw erased and never verified (a stop, a power cut, a failed verify): the run reads
          // them back and finishes them, whatever a piece holds.
          allow: [...new Set([...journal.partWritten(), ...factoryPart])],
          journal: async (n) => {
            await j.note(n);
            // a sector's time runs from the end of the one before, so it counts the read-back of what is there
            // now (about 2 min over MIDI when it is not a known build), which comes before the erase
            if (n.state === "written") {
              verified = n.sector;
              doneSecs.push((performance.now() - sectorT0) / 1000);
              sectorT0 = performance.now();
            }
          },
          shouldStop: () => stopRef.current,
          progress: async (e) => {
            if (e.kind === "scan") {
              sectorT0 = performance.now();
              const n = (e.sector - 0x80000) / 0x20000 + 1;
              if (n % 4 === 0 || n === e.of) setRun({ phase: "scan", n, of: e.of });
            } else if (e.kind === "sector") {
              if (await running(unitNow)) throw new WriteError(PLAYING_MID_WRITE);
              setRun({ phase: "rom", k: e.k, of: e.of, sector: e.sector, verified, eta: sectorEta(e.of - e.k + 1, doneSecs, demo) });
            } else {
              setRun((cur) => (cur.phase === "rom" ? { ...cur, verified, eta: sectorEta(cur.of - cur.k + 1, doneSecs, demo) } : cur));
            }
            await yieldToPage();
          },
        });
        await journal.finish();
      }
      setRun({ phase: "user", done: 0, total: 1 });
      if (await running(conn.unit)) throw new WriteError(PLAYING_MID_WRITE);
      await restore(conn.unit, job.files.get("restore.syx") as Uint8Array, {
        progress: async (done, total) => {
          setRun({ phase: "user", done, total });
          await yieldToPage();
        },
      });
      await journal.markRestored();
      setRun({ phase: "done", job, written: doneSecs.length });
      setResume(null);
      setErase("");
    } catch (e) {
      const part = journal?.partWritten() ?? [];
      if (e instanceof Refusal) setRun({ phase: "refused", message: e.message });
      else if (e instanceof ForeignDump) {
        setRun({
          phase: "refused",
          sectors: e.sectors,
          message: `Nothing written: ${e.sectors.length} sound-ROM sector(s) on the unit differ from the backup in this browser and from every build it knows. The backup may be another unit's (writing would put its bytes into this one), or another tool changed the ROM.`,
        });
      } else if (e instanceof WriteStopped) setRun({ phase: "stopped", message: "Stopped.", part });
      else setRun({ phase: "failed", message: e instanceof Error ? e.message : String(e), part });
    } finally {
      guards.stop();
      await release();
      setRescan((n) => n + 1);
    }
  }

  // -- drawing
  const entries = [...pads.values()];
  const allSame = entries.length > 0 && entries.every((e) => e.info && e.info.rate === entries[0]?.info?.rate && e.info.channels === entries[0]?.info?.channels);
  const convertible = [...pads].filter(([, e]) => !e.converted && !e.unreadable && (e.problem || otherRate(e))).map(([p]) => p);
  const locked = active || !!resume;

  return (
    <>
      {resume && !active && (
        <section class="card warn-card">
          <h2>A write stopped part-way</h2>
          <p>
            Started {new Date(resume.journal.started).toLocaleString()} with the v{resume.journal.stub} writer.{" "}
            {resume.journal.finished
              ? "The sound ROM was written; the user memory (the Drum Set) was not."
              : resume.journal.sectors.some((s) => s.state === "erasing")
                ? `${sectorsWords(resume.journal.sectors.filter((s) => s.state === "erasing").map((s) => s.sector)).replace(/^s/, "S")} may be part-written.`
                : "No sector was left part-written."}
            {!resume.journal.finished && (
              <SectorAddresses sectors={resume.journal.sectors.filter((s) => s.state === "erasing").map((s) => s.sector)} />
            )}
          </p>
          {resume.job ? (
            <p>
              <b>Run it again</b> below: it checks every sector on the unit, reads back what a stop left, and carries on
              (Drum Set {kitLabel(resume.job.kit)} {resume.job.name}, {resume.job.sectors} sectors). A new bank can be
              planned once it is finished.
            </p>
          ) : (
            <p class="bad">
              The build it was writing is not in this browser any more. Put the factory sound ROM back (Restore), or, if
              the unit says "assert" at boot, rebuild that sector (
              <button
                class="link"
                onClick={() => props.goRecovery?.(resume.journal.sectors.find((x) => x.state === "erasing")?.sector)}
              >
                Recovery
              </button>
              ).
            </p>
          )}
        </section>
      )}

      <section class="card">
        <h2>Drum Sets: a user Drum Set from your samples</h2>
        <p>
          Your WAVs go onto the pads of one user Drum Set. Each one overwrites a factory sample in the sound ROM (the
          old sound is gone until you restore the ROM from your backup), and writing the Drum Set{" "}
          <b>replaces all user memory</b>: every user pattern, song and Drum Set on the unit.
        </p>
        {safety && !safety.ok && (
          <p class="note bad">
            <b>Before you start:</b> writing needs a complete ROM backup of this unit, the way back to its factory
            sounds (about 8 h over MIDI, about 15 min a bank). {safetyText(safety)}{" "}
            {props.goBackup && (
              <button class="link" onClick={props.goBackup}>
                Go to Backup & restore →
              </button>
            )}
          </p>
        )}
        <h3>4a. Pads</h3>
        <div class="row">
          <label>
            User Drum Set{" "}
            <select value={String(kit)} disabled={locked} onChange={(e) => setKit(Number((e.target as HTMLSelectElement).value))} aria-label="User Drum Set">
              {Array.from({ length: 100 }, (_, k) => (
                <option value={String(k)} key={k}>
                  {kitLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            name{" "}
            <input
              class="mono name8"
              value={name}
              maxLength={8}
              disabled={locked}
              aria-label="Drum Set name"
              onInput={(e) => setNameRaw(setName((e.target as HTMLInputElement).value))}
            />
          </label>
          <span class="muted small">(8 characters)</span>
          <label class={`filebtn button-like${locked ? " off" : ""}`}>
            Add WAVs to the empty pads…
            <input
              class="sr-only"
              type="file"
              multiple
              accept=".wav,audio/*"
              aria-label="Add WAVs"
              disabled={locked}
              onChange={(e) => {
                const fs = [...((e.target as HTMLInputElement).files ?? [])];
                const first = Array.from({ length: PADS }, (_, i) => i + 1).find((p) => !pads.has(p)) ?? 1;
                putFiles(first, fs);
                (e.target as HTMLInputElement).value = "";
              }}
            />
          </label>
        </div>
        <div class="row bank-switch" role="group" aria-label="Pad bank">
          {(["DRUM", "PERC"] as const).map((b) => {
            const n = [...pads.keys()].filter((p) => padBank(p).bank === b).length;
            return (
              <button
                key={b}
                class={`tab${bank === b ? " on" : ""}`}
                aria-pressed={bank === b}
                onClick={() => setBank(b)}
              >
                {b}
                {n ? ` · ${n} file${n === 1 ? "" : "s"}` : ""}
              </button>
            );
          })}
          <span class="muted small">
            Pads as on the unit. Click a pad to choose a file, or drop WAVs on it; drag a file to another pad to move it.
          </span>
        </div>
        <div class="sr18 padsonly">
          <PadGrid
            render={(pp, style) => {
              const p = bank === "DRUM" ? pp.pad : pp.pad + 12;
              return (
                <BankPad
                  key={p}
                  pad={p}
                  face={pp}
                  style={style}
                  entry={pads.get(p)}
                  locked={locked}
                  onFiles={(fs) => putFiles(p, fs)}
                  onDragFrom={() => (dragFrom.current = p)}
                  onDropFrom={() => {
                    if (dragFrom.current !== null) movePad(dragFrom.current, p);
                    dragFrom.current = null;
                  }}
                />
              );
            }}
          />
        </div>
        {pads.size > 0 && (
          <ul class="padfiles">
            {[...pads.keys()]
              .sort((x, y) => x - y)
              .map((p) => (
                <PadRow
                  key={p}
                  pad={p}
                  entry={pads.get(p) as PadEntry}
                  busy={converting.includes(p)}
                  locked={locked}
                  onRemove={() => removePad(p)}
                  onConvert={() => convert([p])}
                  onUndo={() => undoConvert(p)}
                  onMove={(to) => movePad(p, to)}
                />
              ))}
          </ul>
        )}
        {entries.length > 0 && (
          <p class="small">
            {allSame && entries[0]?.info
              ? `All files are ${entries[0].info.rate / 1000} kHz mono 16-bit: they go in as they are.`
              : `${entries.filter((e) => !e.problem).length} of ${entries.length} file${entries.length === 1 ? "" : "s"} go in as they are.`}{" "}
            {entries.some(otherRate) && "A rate other than 22050 Hz plays at its own pitch; converting is optional. "}
            {convertible.length > 0 && (
              <button disabled={locked || converting.length > 0} onClick={() => convert(convertible)}>
                Convert {convertible.length === entries.length ? "all" : `${convertible.length}`} to 22 kHz mono
              </button>
            )}{" "}
            {convertible.length > 0 && (
              <span class="muted">
                (converted in your browser: not yet compared with the reference tool, jtx-remote)
              </span>
            )}
          </p>
        )}
        {converting.length > 0 && <p class="busy">Converting…</p>}
        {padNote && <p class="warn">{padNote}</p>}
      </section>

      {pads.size > 0 && !resume && (
        <section class="card">
          <h3>4b. Plan and impact</h3>
          {planning && !planned && <p class="busy">Planning…</p>}
          {planNote && (
            <p class="bad">
              {planNote}{" "}
              {planNote.includes("Backup & restore") && props.goBackup && (
                <button class="link" onClick={props.goBackup}>
                  → Backup &amp; restore
                </button>
              )}
            </p>
          )}
          {planned && (
            <PlanView
              planned={planned}
              pins={pins}
              locked={locked}
              changing={changing}
              setChanging={setChanging}
              showAll={showAll}
              setShowAll={setShowAll}
              pin={(p, sid) => {
                setPins((m) => new Map(m).set(p, sid));
                setChanging(null);
              }}
              unpin={dropPin}
              pads={pads}
              download={() => {
                const f = planned.build.files;
                download(`sr18-bank-${kitLabel(kit)}-restore.syx`, f.get("restore.syx") as Uint8Array);
              }}
            />
          )}
        </section>
      )}

      {job && run.phase !== "done" && (
        <section class="card">
          <h3>4c. Before writing{resume ? " (run it again)" : ""}</h3>
          <p class="warn">
            ⚠ Writing a Drum Set replaces ALL user memory: every user pattern, song and Drum Set on the unit.
          </p>
          <dl class="facts">
            <dt>Your patterns &amp; songs</dt>
            <dd>
              {props.captured?.complete ? (
                <span>
                  <span class="ok">
                    ✓ captured {props.captured.at.toLocaleString()} (SEND OUT MIDI, {props.captured.packets} packets)
                  </span>{" "}
                  <button class="link" onClick={() => download(captureName(props.captured as CapturedDump), dumpSyx(props.captured as CapturedDump))}>
                    Download .syx
                  </button>
                </span>
              ) : (
                <div>
                  <span class="muted">none captured in this session.</span> <Untested claim="capture.send-out" />
                  {conn && <CaptureCard conn={conn} onCaptured={props.onCaptured} compact />}
                  <label class="check">
                    <input type="checkbox" checked={skipBackup} disabled={active} onChange={(e) => setSkipBackup((e.target as HTMLInputElement).checked)} />
                    Skip: I don't need my user patterns, songs and Drum Sets (they will be gone)
                  </label>
                </div>
              )}
            </dd>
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
                  → Backup &amp; restore
                </button>
              )}
            </dd>
            <dt>Unit</dt>
            <dd>
              <ReadyLine ready={ready} checking={checking} />{" "}
              <button disabled={!conn || active || checking} onClick={check}>
                Check the unit is ready to write
              </button>
              {conn?.sim && !active && (
                <button
                  class="link demo-btn"
                  onClick={() => {
                    const sim = conn.sim;
                    if (!sim) return;
                    sim.setRunning(!sim.running());
                    setReady(null);
                  }}
                >
                  Demo: press {conn.sim.running() ? "STOP" : "PLAY"} on the unit
                </button>
              )}
            </dd>
          </dl>
          <details class="more">
            <summary>Advanced: the flash writer</summary>
            <StubChoice stub={stub} setStub={setStub} disabled={active} />
          </details>
          <label class="check">
            <input type="checkbox" checked={unplugged} disabled={active} onChange={(e) => setUnplugged((e.target as HTMLInputElement).checked)} />
            I have unplugged every other MIDI source from the SR-18 (keyboard, sequencer, a DAW sending clock), and
            won't play the unit while it writes.
          </label>
          <div class="row">
            <label>
              Type ERASE to continue{" "}
              <input
                class="mono"
                value={erase}
                disabled={active}
                aria-label="Type ERASE"
                onInput={(e) => setErase((e.target as HTMLInputElement).value)}
                size={8}
              />
            </label>
            <button class="primary" disabled={!canWrite} onClick={write}>
              {resume ? "Run it again" : "Write to the SR-18"}
            </button>
          </div>
          {!canWrite && !active && <p class="muted small">{whyNot({ conn, safety, backupOk, ready, unplugged, erase })}</p>}
        </section>
      )}

      {run.phase !== "idle" && (
        <section class="card" aria-live="polite">
          <h3>4d. Writing</h3>
          <WriteProgress run={run} total={job?.sectors ?? 0} onStop={() => (stopRef.current = true)} />
          {run.phase === "done" && (
            <>
              <p class="ok">
                ✓ Done. Power-cycle the SR-18, then choose USER drum set {kitLabel(run.job.kit)} ({run.job.name}).
              </p>
              <p>
                The new samples only sound after a power-cycle: there is no remote reload yet. User pattern{" "}
                {String(run.job.kit).padStart(2, "0")} and user song {String(run.job.kit).padStart(2, "0")} (empty, one
                bar) select the Drum Set too.
                <IfUntested claim="bank.plays-after-power-cycle">
                  {" "}
                  A sample written from the browser playing after a power-cycle is{" "}
                  <Untested claim="bank.plays-after-power-cycle" /> on a unit.
                </IfUntested>
              </p>
              <p>
                This write replaced all user memory: the unit's own patterns, songs and Drum Sets are gone from it.{" "}
                {props.captured?.complete ? (
                  <>
                    Put yours back from the copy saved before the write:{" "}
                    <button class="link" onClick={props.goRestore}>
                      Restore → my patterns &amp; songs
                    </button>
                    . That also replaces this Drum Set, so save it on the unit first if you want both.
                  </>
                ) : (
                  "No copy of them was saved in this session."
                )}
              </p>
              <div class="row">
                <button
                  onClick={() => {
                    setRun({ phase: "idle" });
                    setPads(new Map());
                    setPins(new Map());
                    setErase("");
                    setReady(null);
                  }}
                >
                  Write another Drum Set
                </button>
              </div>
              {conn?.sim && <DemoAfterWrite conn={conn} pads={run.job.pads} kit={run.job.kit} name={run.job.name} />}
            </>
          )}
          {(run.phase === "stopped" || run.phase === "failed") && (
            <>
              <p class={run.phase === "failed" ? "bad" : "warn"}>
                {run.phase === "failed" ? `✗ The write stopped: ${run.message}` : "! Stopped."}{" "}
                {run.part.length
                  ? `${sectorsWords(run.part).replace(/^s/, "S")} may be part-written.`
                  : "No sector was left part-written."}
                <SectorAddresses sectors={run.part} />
              </p>
              <p>
                A stop can be resumed: <b>run it again</b> (above). It checks every sector on the unit, reads back what the
                stop left and carries on. Do not power-cycle the unit until it has finished; if it says "assert" at boot,
                rebuild that sector from your backup in{" "}
                <button class="link" onClick={() => props.goRecovery?.(run.part[0])}>
                  Recovery
                </button>
                {run.part.length ? " (the sector is chosen for you there)" : ""}.
              </p>
            </>
          )}
          {run.phase === "refused" && (
            <>
              <p class="bad">✗ {run.message}</p>
              {run.sectors && (
                <p class="mono small">
                  {run.sectors.slice(0, 32).map(hx7).join(" ")}
                  {run.sectors.length > 32 ? " …" : ""}
                </p>
              )}
              {run.sectors && (
                <p>
                  Use this unit's own ROM backup (Backup & restore). If you know those sectors were written by this page in another
                  browser, put the factory sound ROM back from there first.
                </p>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

function whyNot(s: { conn: Connection | null; safety: Safety | null; backupOk: boolean; ready: UnitReady | null; unplugged: boolean; erase: string }): string {
  const left: string[] = [];
  if (!s.conn) left.push("choose a unit");
  if (!s.safety?.ok) left.push("a complete ROM backup");
  if (!s.backupOk) left.push("your patterns & songs saved, or the skip");
  if (!s.ready?.ok) left.push("Check the unit is ready to write");
  if (!s.unplugged) left.push("the MIDI sources ticked");
  if (s.erase.trim() !== "ERASE") left.push("ERASE typed");
  return `Still needed: ${left.join(", ")}.`;
}

/** One pad of the grid: its printed face, and the file on it (or "+ WAV"). Click to choose, drop to add or move. */
function BankPad(props: {
  pad: number;
  face: import("./panelLayout").PanelPad;
  style: Record<string, string>;
  entry?: PadEntry;
  locked: boolean;
  onFiles: (fs: File[]) => void;
  onDragFrom: () => void;
  onDropFrom: () => void;
}) {
  const { pad, entry: e } = props;
  const [over, setOver] = useState(false);
  const name = padText(pad);
  return (
    <label
      class={`key padkey bankpad${over ? " over" : ""}${e ? " full" : ""}${e?.problem ? " problem" : ""}`}
      style={props.style}
      title={e ? `${name}: ${e.name}` : `${name}: choose a WAV, or drop one here`}
      draggable={!!e && !props.locked}
      onDragStart={(ev) => {
        props.onDragFrom();
        ev.dataTransfer?.setData("text/plain", String(pad));
      }}
      onDragOver={(ev) => {
        if (props.locked) return;
        ev.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setOver(false);
        if (props.locked) return;
        const fs = [...(ev.dataTransfer?.files ?? [])];
        if (fs.length) props.onFiles(fs);
        else props.onDropFrom();
      }}
    >
      <PadFace p={props.face}>
        <span class={`padfile${e ? "" : " muted"}`}>{e ? e.name : "+ WAV"}</span>
      </PadFace>
      <input
        class="sr-only"
        type="file"
        accept=".wav,audio/*"
        aria-label={`Pad ${pad} file`}
        disabled={props.locked}
        onChange={(ev) => {
          const fs = [...((ev.target as HTMLInputElement).files ?? [])];
          if (fs.length) props.onFiles(fs);
          (ev.target as HTMLInputElement).value = "";
        }}
      />
    </label>
  );
}

/** A filled pad's details under the grid: the file, its format, convert, move and take off. */
function PadRow(props: {
  pad: number;
  entry: PadEntry;
  busy: boolean;
  locked: boolean;
  onRemove: () => void;
  onConvert: () => void;
  onUndo: () => void;
  onMove: (to: number) => void;
}) {
  const { pad, entry: e } = props;
  return (
    <li class={`pad full${e.problem ? " problem" : ""}`}>
      <span class="padwhere">{padText(pad)}</span>
      <span class="what">
        <span class="fname" title={e.name}>
          {e.name}
        </span>{" "}
        <span class="meta">
          {kb(e.bytes.length)}
          {e.info && ` ${secs(e)} · ${e.info.rate} Hz ${e.info.channels === 1 ? "mono" : e.info.channels === 2 ? "stereo" : `${e.info.channels} ch`}`}
        </span>{" "}
        {e.converted && (
          <span class="tag soft" title="Converted in this browser with WebAudio; not yet compared with the reference tool (jtx-remote)">
            converted in your browser
          </span>
        )}
        {e.problem && (
          <span class="bad small">
            {" "}
            {e.unreadable ? "This file isn't audio this page can read. Take it off." : e.problem}
          </span>
        )}{" "}
        {!props.locked && (
          <span class="acts">
            {!e.converted && !e.unreadable && (e.problem || otherRate(e)) && (
              <button class="link" disabled={props.busy} onClick={props.onConvert}>
                convert to 22 kHz mono
              </button>
            )}
            {e.converted && (
              <button class="link" onClick={props.onUndo}>
                undo convert
              </button>
            )}{" "}
            <select
              aria-label={`Move the file on pad ${pad}`}
              value=""
              onChange={(ev) => {
                const to = Number((ev.target as HTMLSelectElement).value);
                if (to) props.onMove(to);
              }}
            >
              <option value="">move to…</option>
              {Array.from({ length: PADS }, (_, i) => i + 1)
                .filter((p) => p !== pad)
                .map((p) => (
                  <option value={String(p)} key={p}>
                    {padText(p)}
                  </option>
                ))}
            </select>{" "}
            <button class="link" aria-label={`Take the file off pad ${pad}`} onClick={props.onRemove}>
              take off
            </button>
          </span>
        )}
      </span>
    </li>
  );
}

function PlanView(props: {
  planned: Planned;
  pins: Map<number, string>;
  locked: boolean;
  changing: number | null;
  setChanging: (p: number | null) => void;
  showAll: { sounds: boolean; kits: boolean };
  setShowAll: (s: { sounds: boolean; kits: boolean }) => void;
  pin: (pad: number, sid: string) => void;
  unpin: (pad: number) => void;
  download: () => void;
  pads: Map<number, PadEntry>;
}) {
  const { build, impact: im, samples, users, keep } = props.planned;
  const [lo, hi] = im.minutes;
  const slotsUsed = new Set(build.plan.pads.map((p) => p.slot));
  const pinnedElsewhere = (pad: number) => new Set([...props.pins].filter(([p]) => p !== pad).map(([, s]) => s));
  const bySize = useMemo(() => [...samples].sort((a, b) => a.length - b.length || (a.id < b.id ? -1 : 1)), [samples]);
  const SHOW = 8;
  const list = (xs: string[], all: boolean) => (all || xs.length <= SHOW ? xs : xs.slice(0, SHOW));
  const kitName = (k: string) => {
    const [kind, n] = k.split(":");
    return kind === "drum" ? n : `${n} (${kind === "aux" ? "PERC" : (kind ?? "").toUpperCase()})`;
  };
  return (
    <>
      <p>
        <b>These factory sounds will be replaced</b> (gone until you restore the ROM from your backup):{" "}
        {list(im.sounds, props.showAll.sounds).join(", ") || "none"}
        {im.sounds.length > SHOW && (
          <>
            {" "}
            <button class="link" onClick={() => props.setShowAll({ ...props.showAll, sounds: !props.showAll.sounds })}>
              {props.showAll.sounds ? "show fewer" : `… show all ${im.sounds.length}`}
            </button>
          </>
        )}
        . Kits that use them: {list(im.kits, props.showAll.kits).map(kitName).join(", ") || "none"}
        {im.kits.length > SHOW && (
          <>
            {" "}
            <button class="link" onClick={() => props.setShowAll({ ...props.showAll, kits: !props.showAll.kits })}>
              {props.showAll.kits ? "show fewer" : `… show all ${im.kits.length}`}
            </button>
          </>
        )}
        .
      </p>
      <p class="muted">
        <b>
          {build.plan.pads.length} sample{build.plan.pads.length === 1 ? "" : "s"}, {(im.bytes / 1e6).toFixed(2)} MB →{" "}
          {build.plan.pads.length} factory slot{build.plan.pads.length === 1 ? "" : "s"} in {im.sectors} sector
          {im.sectors === 1 ? "" : "s"} · about {lo}–{hi} min to write
        </b>
      </p>
      <p class="muted small">
        Each file replaces one factory sample at least as big. The best fit is picked for you; "change" picks another
        sound to give up (a changed choice stays pinned).
      </p>
      <div class="scroll">
        <table class="lib plan">
          <thead>
            <tr>
              <th>Pad</th>
              <th>Your file</th>
              <th>Replaces the sample of</th>
              <th class="num">Its size</th>
              <th>Plays as</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {im.pads.map((p) => {
              const pinned = props.pins.get(p.pad) === p.slot;
              const taken = pinnedElsewhere(p.pad);
              const choices = bySize.filter((s) => s.length >= p.bytes && !keep.has(s.id) && !taken.has(s.id));
              return (
                <tr key={p.pad}>
                  <td>{padText(p.pad)}</td>
                  <td class="mono">{props.pads.get(p.pad)?.name ?? p.file.slice(3)}</td>
                  <td>
                    {props.changing === p.pad ? (
                      <select
                        aria-label={`Slot for pad ${p.pad}`}
                        value={p.slot}
                        onChange={(e) => props.pin(p.pad, (e.target as HTMLSelectElement).value)}
                      >
                        {choices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {(users.get(s.id) ?? []).join(", ") || "a sample no sound uses"} · {kb(s.length)} · {s.id}
                            {slotsUsed.has(s.id) && s.id !== p.slot ? " · (another pad's now)" : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <>
                        {p.usedBy.join(", ") || <span class="muted">no sound</span>}{" "}
                        <span class="muted small mono" title="the factory sample's id">
                          {p.slot}
                        </span>
                      </>
                    )}{" "}
                    {pinned && <span class="tag soft">pinned</span>}
                  </td>
                  <td class="num">{kb(p.slotBytes)}</td>
                  <td>{p.host}</td>
                  <td class="acts">
                    {!props.locked && props.changing !== p.pad && (
                      <button class="link" onClick={() => props.setChanging(p.pad)} aria-label={`Change the slot of pad ${p.pad}`}>
                        change
                      </button>
                    )}
                    {!props.locked && props.changing === p.pad && (
                      <button class="link" onClick={() => props.setChanging(null)}>
                        done
                      </button>
                    )}
                    {!props.locked && props.pins.has(p.pad) && (
                      <button class="link" onClick={() => props.unpin(p.pad)}>
                        unpin
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <details class="more">
        <summary>Details</summary>
        <dl class="facts">
          <dt>{im.sounds.length} sounds</dt>
          <dd>
            {im.sounds.join(", ")}
            <div class="muted small">
              {im.hosts.length} play a new sample (one per pad); {im.damaged.length} others share a replaced sample and
              will sound different too.
            </div>
          </dd>
          <dt>{im.kits.length} kits</dt>
          <dd>{im.kits.map(kitName).join(", ") || "none"}</dd>
          <dt>Sectors</dt>
          <dd class="mono small">{build.plan.sectors.map(hx7).join(" ")} (the sound directory last)</dd>
          <dt>User memory</dt>
          <dd>
            The page writes it for you after the sound ROM ({build.restore.blocks} blocks: the factory Setup, Drum Set{" "}
            {kitLabel(build.plan.kit)} and the pattern and song that select it).{" "}
            <button class="link" onClick={props.download}>
              Download it (restore.syx)
            </button>{" "}
            only to load this Drum Set again later without rebuilding it.
          </dd>
        </dl>
      </details>
    </>
  );
}

function WriteProgress({ run, total, onStop }: { run: Run; total: number; onStop: () => void }) {
  const romDone = run.phase === "user" || run.phase === "done";
  return (
    <>
      {run.phase === "preparing" && <p class="busy">{run.what}</p>}
      {run.phase === "scan" && (
        <p class="stats">
          Checking the unit's sound ROM against the backup <Bar done={run.n} total={run.of} /> {run.n} / {run.of} sectors
        </p>
      )}
      {(run.phase === "rom" || romDone) && (
        <p class="stats">
          Sound ROM{" "}
          {run.phase === "rom" ? (
            <>
              <Bar done={run.k - 1} total={run.of} /> {run.k - 1} / {run.of} sectors{" "}
              {run.verified !== null && <span class="ok">{sectorWords(run.verified)} verified ✓</span>} {run.eta}
            </>
          ) : (
            <>
              <Bar done={1} total={1} /> <span class="ok">✓ written and verified</span>
              {run.phase === "done" && run.written === 0 && total > 0 ? " (nothing left to write)" : ""}
            </>
          )}
        </p>
      )}
      {(run.phase === "scan" || run.phase === "rom" || run.phase === "user" || run.phase === "done") && (
        <p class="stats">
          User memory{" "}
          {run.phase === "user" ? (
            <>
              <Bar done={run.done} total={run.total} /> {Math.round((100 * run.done) / Math.max(run.total, 1))}% (written,
              then read back)
            </>
          ) : run.phase === "done" ? (
            <span class="ok">✓ written and read back</span>
          ) : (
            <span class="muted">· (after the sound ROM)</span>
          )}
        </p>
      )}
      {ACTIVE.has(run.phase) && (
        <>
          <p class="warn">Do not play the unit or send it MIDI. A stop can be resumed: run it again.</p>
          {run.phase !== "user" && <button onClick={onStop}>Stop</button>}
        </>
      )}
    </>
  );
}
