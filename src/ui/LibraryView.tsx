/**
 * Library: the factory samples, sounds and kits, from a ROM backup in this browser (or, slowly, from the unit
 * itself). Filter, see what uses what, listen (WebAudio, from the backup's bytes), and download WAVs.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DumpEOF, DumpReader, type Stores } from "../rom/dumpstore";
import { SoundRom, catalogueLines, sampleUsers, seconds, soundKits, type Reader, type Sample, type Sound } from "../rom/soundrom";
import { sampleWav } from "../formats/wav";
import { tarParts } from "../rom/tar";
import type { Connection } from "./connection";
import { download } from "./download";
import { withUnitLock } from "./guards";
import { UnitPlaying, checkedReader, whileStopped } from "../write/panel";
import type { StubHost } from "../write/stub";
import { PlayingNote } from "./playing";

type Tab = "sounds" | "samples" | "kits";

interface Lib {
  rom: SoundRom;
  source: string;
  /** Read from the unit itself (each sample read again over MIDI, under the unit lock, refused while it plays). */
  live: boolean;
  /** The unit a live library reads from (the one it was opened on, whatever the page has chosen since). */
  unit: StubHost | null;
  samples: Sample[];
  sounds: Sound[];
  kits: Map<string, string[]>;
  users: Map<string, string[]>;
  inKits: Map<string, string[]>;
  byId: Map<string, Sample>;
}

async function load(read: Reader, source: string, unit: StubHost | null = null): Promise<Lib> {
  const rom = new SoundRom(read);
  const samples = await rom.samples(true);
  const sounds = await rom.sounds(true);
  const kits = await rom.kits();
  return {
    rom,
    source,
    live: unit !== null,
    unit,
    samples,
    sounds,
    kits,
    users: await sampleUsers(rom, sounds),
    inKits: soundKits(kits),
    byId: new Map(samples.map((s) => [s.id, s])),
  };
}

let audio: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;

/** Told when the sample playing changes (its id, or null when it ends). */
let onPlaying: ((id: string | null) => void) | null = null;

/**
 * The page's one AudioContext (the Sounds tab and the Demo unit's pads share it), made at the first sound. Null where
 * the browser has none, and before the page has had a user gesture: browsers start sound only after one.
 */
export function audioContext(): AudioContext | null {
  if (!audio) {
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return null;
    const ua = (globalThis.navigator as (Navigator & { userActivation?: { hasBeenActive: boolean } }) | undefined)?.userActivation;
    if (ua && !ua.hasBeenActive) return null;
    audio = new AC();
  }
  if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  return audio;
}

/** A sample's 16-bit PCM (little-endian, interleaved) as an AudioBuffer; null when it holds no frames. */
export function pcmBuffer(ctx: BaseAudioContext, s: Sample, pcm: Uint8Array): AudioBuffer | null {
  const ch = s.channels || 1;
  const frames = Math.floor(pcm.length / (2 * ch));
  if (!frames || !s.rate) return null;
  const buf = ctx.createBuffer(ch, frames, s.rate);
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let c = 0; c < ch; c++) {
    const out = buf.getChannelData(c);
    for (let i = 0; i < frames; i++) out[i] = view.getInt16(2 * (i * ch + c), true) / 32768;
  }
  return buf;
}

/** Play a sample's 16-bit PCM once (one at a time: a new one stops the last; its ▶ shows it). */
export function play(s: Sample, pcm: Uint8Array): void {
  const ctx = audioContext();
  if (!ctx) return;
  playing?.stop();
  const buf = pcmBuffer(ctx, s, pcm);
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.onended = () => {
    if (playing === src) {
      playing = null;
      onPlaying?.(null);
    }
  };
  src.start();
  playing = src;
  onPlaying?.(s.id);
}

/** Play a buffer once over whatever sounds (a pad hit: hits overlap, as on the unit). False when nothing could play. */
export function playOver(buf: AudioBuffer | null): boolean {
  const ctx = audioContext();
  if (!ctx || !buf) return false;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  return true;
}

/** The kinds of kit as the unit's pad banks name them (the firmware's tables are drum, aux and bass). */
const KIT_KIND: Record<string, string> = { drum: "DRUM", aux: "PERC", bass: "BASS" };

/** "drum:Rock 1" as "Rock 1 (DRUM)". */
function kitText(k: string): string {
  const i = k.indexOf(":");
  if (i < 0) return k;
  const kind = k.slice(0, i);
  return `${k.slice(i + 1)} (${KIT_KIND[kind] ?? kind})`;
}

function fmtSecs(s: Sample): string {
  const x = seconds(s);
  return x === null ? "" : `${x.toFixed(2)} s`;
}

function matches(filter: string, ...cols: (string | number | null | undefined)[]): boolean {
  if (!filter) return true;
  const f = filter.toLowerCase();
  return cols.some((c) => c !== null && c !== undefined && String(c).toLowerCase().includes(f));
}

const SHOW = 200;

/** A sound name (8 bytes of Latin-1 from the ROM) as part of a file name: no path separators. */
function fileSafe(name: string): string {
  return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_") || "sound";
}

export function LibraryView(props: {
  conn: Connection | null;
  stores: Stores;
  label: string;
  dumpsChanged: number;
  /** A backup is running in this tab: the unit is busy. */
  dumping?: boolean;
  /** Go to the Remote panel (to press STOP when the unit is playing). */
  goRemote?: () => void;
  /** Backup & restore, where a ROM backup is made or imported. */
  goBackup?: () => void;
}) {
  const { conn, stores, label, dumping } = props;
  const [lib, setLib] = useState<Lib | null>(null);
  const [labels, setLabels] = useState<string[]>([]);
  const [from, setFrom] = useState<string>(label);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last live read was refused: the unit is playing. */
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>("sounds");
  /** The sample sounding now (its ▶ shows it). */
  const [sounding, setSounding] = useState<string | null>(null);
  useEffect(() => {
    onPlaying = setSounding;
    return () => {
      onPlaying = null;
    };
  }, []);
  const [filter, setFilter] = useState("");
  const [all, setAll] = useState(false);
  const cancel = useRef(false);

  useEffect(() => {
    void stores.labels().then((l) => {
      setLabels(l);
      setFrom((cur) => (l.includes(cur) ? cur : l.includes(label) ? label : (l[0] ?? "")));
    });
  }, [stores, label, props.dumpsChanged]);

  async function openDump() {
    setError(null);
    setBusy("Reading the backup…");
    try {
      const reader = await DumpReader.open(stores.open(from));
      setLib(await load(reader.read, `the backup “${from}” in this browser`));
    } catch (e) {
      setError(
        e instanceof DumpEOF
          ? `The backup “${from}” does not reach that far yet (${e.message}): the lists need every sample's header. ` +
              `Finish it in Backup & restore first.`
          : `Could not read the backup: ${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setBusy(null);
    }
  }

  async function openLive() {
    if (!conn) return;
    setError(null);
    setPlaying(false);
    cancel.current = false;
    let bytes = 0;
    const t0 = performance.now();
    const unit = conn.unit;
    // A playing unit re-latches the flash bank under the read: the run flag is checked before, between reads (at
    // most once a second) and after (src/write/panel.ts whileStopped, checkedReader).
    const read: Reader = checkedReader(unit, async (off: number, n: number) => {
      if (cancel.current) throw new Error("stopped");
      const out = await unit.readFlash(off, n);
      bytes += out.length;
      setBusy(`Reading the unit… ${(bytes / 1024).toFixed(1)} KB in ${Math.round((performance.now() - t0) / 1000)} s`);
      return out;
    });
    setBusy("Reading the unit…");
    try {
      // One tab, one job at the unit: a backup here or in another tab holds the lock.
      const got = await withUnitLock(() => whileStopped(unit, () => load(read, conn.kind === "demo" ? "the Demo unit, read live" : "the unit itself, read live over MIDI", unit)));
      if (got === "busy") setError("The unit is busy: a backup is running (in this tab or another). Read the lists from the backup instead.");
      else setLib(got);
    } catch (e) {
      if (e instanceof UnitPlaying) setPlaying(true);
      else setError(`Stopped: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function pcmOf(s: Sample): Promise<[Sample, Uint8Array]> {
    if (!lib) throw new Error("no library");
    if (!lib.live) return lib.rom.samplePcm({ ...s });
    cancel.current = false;
    const unit = lib.unit as StubHost;
    const got = await withUnitLock(() => whileStopped(unit, () => lib.rom.samplePcm({ ...s })));
    if (got === "busy") throw new Error("The unit is busy: a backup is running (in this tab or another).");
    return got;
  }

  async function act(what: string, fn: () => Promise<void>) {
    setError(null);
    setPlaying(false);
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      if (e instanceof UnitPlaying) setPlaying(true);
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const playSample = (s: Sample) => act("Reading the sample…", async () => play(...(await pcmOf(s))));
  const wavSample = (s: Sample) =>
    act("Building the WAV…", async () => {
      const [f, pcm] = await pcmOf(s);
      download(`${s.id}.wav`, sampleWav(f, pcm), "audio/wav");
    });
  const playSound = (snd: Sound) => {
    const s = lib?.byId.get(snd.sampleIds[0] ?? "");
    if (s) void playSample(s);
  };
  const wavSound = (snd: Sound) =>
    act("Building the WAVs…", async () => {
      const files = [];
      for (const sid of snd.sampleIds) {
        const s = lib?.byId.get(sid);
        if (!s) continue;
        const [f, pcm] = await pcmOf(s);
        files.push({ name: `${fileSafe(snd.name)}_${sid}.wav`, data: sampleWav(f, pcm) });
      }
      if (files.length === 1) download(files[0]!.name, files[0]!.data, "audio/wav");
      else if (files.length) download(`${fileSafe(snd.name)}.tar`, tarParts(files), "application/x-tar");
    });
  const tsv = (t: Tab) =>
    act("Building the table…", async () => {
      if (!lib) return;
      const flags = t === "samples" ? ["--samples", "--detail", "--usage"] : t === "sounds" ? ["--sounds", "--usage"] : ["--kits"];
      // A live library reads the unit again here: under the lock, and refused while it plays, as the other reads.
      const lines = lib.unit
        ? await withUnitLock(() => whileStopped(lib.unit as StubHost, () => catalogueLines(lib.rom, flags)))
        : await catalogueLines(lib.rom, flags);
      if (lines === "busy") throw new Error("The unit is busy: a backup is running (in this tab or another).");
      download(`sr18-${t}.tsv`, new TextEncoder().encode(lines.join("\n") + "\n"), "text/tab-separated-values");
    });

  const rows = useMemo(() => {
    if (!lib) return { samples: [], sounds: [], kits: [] as [string, string[]][] };
    return {
      samples: lib.samples.filter((s) => matches(filter, s.id, ...(lib.users.get(s.id) ?? []))),
      sounds: lib.sounds.filter((s) => matches(filter, s.name, ...s.sampleIds, ...(lib.inKits.get(s.name) ?? []))),
      kits: [...lib.kits].filter(([k, v]) => matches(filter, k, ...v)),
    };
  }, [lib, filter]);

  const live = conn?.kind === "midi";
  return (
    <section class="card">
      <h2>Sounds</h2>
      {!lib && (
        <>
          <p>
            The unit's built-in sounds, read from a ROM backup in this browser: listen to them, see which kits use them,
            and download them as WAVs. A sound is what a pad plays; it is made of one or more samples (recordings).
          </p>
          <div class="row">
            {labels.length > 0 ? (
              <>
                <label>
                  Backup{" "}
                  <select value={from} onChange={(e) => setFrom((e.target as HTMLSelectElement).value)}>
                    {labels.map((l) => (
                      <option value={l} key={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <button class="primary" disabled={!!busy || !from} onClick={openDump}>
                  Open the library
                </button>
              </>
            ) : (
              <span class="muted">
                No ROM backup in this browser yet: make or import one in{" "}
                {props.goBackup ? (
                  <button class="link" onClick={props.goBackup}>
                    Backup &amp; restore
                  </button>
                ) : (
                  "Backup & restore"
                )}
                .
              </span>
            )}
          </div>
          {conn && (
            <p>
              Or{" "}
              <button disabled={!!busy || dumping} onClick={openLive}>
                read the lists from the unit itself
              </button>{" "}
              {live ? "(slow: several minutes for the lists over MIDI, and about a minute per 100 KB of sample)." : "(the Demo unit answers at once)."}
            </p>
          )}
        </>
      )}
      {busy && (
        <p class="busy">
          {busy}{" "}
          {busy.startsWith("Reading the unit") && (
            <button
              onClick={() => {
                cancel.current = true;
              }}
            >
              Stop
            </button>
          )}
        </p>
      )}
      {error && <p class="bad">{error}</p>}
      {playing && <PlayingNote what="Not read" goRemote={props.goRemote} />}
      {lib && (
        <>
          <p class="muted">
            From {lib.source}.{" "}
            <button class="link" onClick={() => setLib(null)}>
              Close
            </button>
          </p>
          <div class="row tabs" role="tablist">
            {(["sounds", "samples", "kits"] as Tab[]).map((t) => (
              <button role="tab" aria-selected={tab === t} class={tab === t ? "tab on" : "tab"} onClick={() => setTab(t)} key={t}>
                {t[0]!.toUpperCase() + t.slice(1)} {t === "samples" ? lib.samples.length : t === "sounds" ? lib.sounds.length : lib.kits.size}
              </button>
            ))}
            <label>
              filter{" "}
              <input type="search" value={filter} onInput={(e) => setFilter((e.target as HTMLInputElement).value)} placeholder="kik" />
            </label>
            <button class="link" onClick={() => tsv(tab)}>
              Download as TSV
            </button>
          </div>
          <div class="scroll">
            {tab === "samples" && (
              <table class="lib">
                <thead>
                  <tr>
                    <th>
                      <span class="sr-only">Listen</span>
                    </th>
                    <th>Sample</th>
                    <th class="num">Bytes</th>
                    <th class="num">Rate</th>
                    <th>Ch</th>
                    <th class="num">Length</th>
                    <th>Loop</th>
                    <th>Used by sounds</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? rows.samples : rows.samples.slice(0, SHOW)).map((s) => {
                    const u = lib.users.get(s.id) ?? [];
                    return (
                      <tr key={s.id}>
                        <td class="acts">
                          <PlayButton id={s.id} label={s.id} sounding={sounding} onClick={() => playSample(s)} />
                          <button onClick={() => wavSample(s)}>WAV</button>
                        </td>
                        <td class="mono">{s.id}</td>
                        <td class="num">{s.length.toLocaleString()}</td>
                        <td class="num">{s.rate} Hz</td>
                        <td>{s.channels === 1 ? "mono" : s.channels === 2 ? "stereo" : s.channels}</td>
                        <td class="num">{fmtSecs(s)}</td>
                        <td>{s.loop === null ? "no loop" : `@${s.loop}`}</td>
                        <td>{u.length ? u.join(", ") : <span class="muted">none</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {tab === "sounds" && (
              <table class="lib">
                <thead>
                  <tr>
                    <th>
                      <span class="sr-only">Listen</span>
                    </th>
                    <th>Sound</th>
                    <th>In kits</th>
                    <th>Samples</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? rows.sounds : rows.sounds.slice(0, SHOW)).map((s) => {
                    const k = lib.inKits.get(s.name) ?? [];
                    return (
                      <tr key={`${s.index}`}>
                        <td class="acts">
                          <PlayButton
                            id={s.sampleIds[0] ?? ""}
                            label={s.name}
                            sounding={sounding}
                            disabled={!s.sampleIds.length}
                            onClick={() => playSound(s)}
                          />
                          <button disabled={!s.sampleIds.length} onClick={() => wavSound(s)} title={s.sampleIds.length > 1 ? "Its samples as WAVs in one .tar" : "Its sample as a WAV"}>
                            {s.sampleIds.length > 1 ? "WAVs" : "WAV"}
                          </button>
                        </td>
                        <td>
                          <b>{s.name}</b>
                        </td>
                        <td>{k.length ? k.map(kitText).join(", ") : <span class="muted">none</span>}</td>
                        <td class="mono small">{s.sampleIds.join(", ")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {tab === "kits" && (
              <table class="lib">
                <thead>
                  <tr>
                    <th>Kit</th>
                    <th title="The pad bank it plays on (the firmware's tables are drum, aux and bass)">Pad bank</th>
                    <th>Sounds</th>
                  </tr>
                </thead>
                <tbody>
                  {(all ? rows.kits : rows.kits.slice(0, SHOW)).map(([k, v]) => {
                    const [kind, name] = [k.slice(0, k.indexOf(":")), k.slice(k.indexOf(":") + 1)];
                    return (
                      <tr key={k}>
                        <td>{name}</td>
                        <td>{KIT_KIND[kind] ?? kind}</td>
                        <td>{v.join(", ")}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          {!all && rows[tab].length > SHOW && (
            <p>
              Showing {SHOW} of {rows[tab].length}.{" "}
              <button class="link" onClick={() => setAll(true)}>
                Show all
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** ▶, or ■ while its sample sounds (pressing it again plays it again from the start). */
function PlayButton(props: { id: string; label: string; sounding: string | null; disabled?: boolean; onClick: () => void }) {
  const on = !!props.id && props.sounding === props.id;
  return (
    <button
      class={on ? "playing-now" : ""}
      title={on ? "Playing" : "Listen"}
      aria-label={`Listen to ${props.label}`}
      aria-pressed={on}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {on ? "■" : "▶"}
    </button>
  );
}
