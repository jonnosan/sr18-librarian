/**
 * A user Drum Set from your own samples: up to 24 pad WAVs -> factory sample slots -> one host factory sound per pad,
 * its keymap re-pointed at the pad's sample -> one user Drum Set whose pads play those hosts -> the files `install`
 * and `restore` take. Files only: nothing is sent. Port of jtx-remote `devices/sr18_bank.py` (`pads_from_dir`,
 * `plan_bank`, `drum_set`, `write_bank`); vectors/bank.json holds every output file to the Python's, byte for byte.
 *
 * 1. **Slots.** Each WAV becomes the SR-18's sample record (16-bit PCM, its own rate and channel count) and
 *    overwrites a factory sample in place, picked by `fit` (largest first, into the smallest slot that holds it,
 *    preferring a sector already being rewritten). `override` pins a pad to a slot; the samples of `keepSounds`, of
 *    the filler and of the bass sound are never overwritten.
 * 2. **Hosts.** A pad plays a factory sound, so each pad gets a fixed-pitch host (keymap byte 290 = 0) whose keymap
 *    is rewritten to one full-range zone on its sample, root 64: first the sounds that play the slot this pad
 *    overwrote, then any other sound an overwritten slot changed, then an untouched one, the one fewest factory kits use.
 * 3. **The Drum Set.** Pads 1-12 DRUMS, 13-24 PERC, each its host at level 99; an empty pad plays the filler at
 *    level 0 (silent). A user Drum Set is a drum-kit file and a bass-program file with the same number.
 * 4. **The restore image** (`restore.syx`): the factory setup, the Drum Set and, unless `pattern` is false, a 1-bar
 *    empty pattern and a one-step song with the same number that select it. **It replaces every user pattern, song
 *    and Drum Set.** On a unit (28 Dec 2026) that empty pattern doesn't choose the Drum Set: an empty user slot shows a factory
 *    pattern (00: World 2), with its own Drum Set. The image stays as jtx-remote makes it. (`pattern: false`, the minimal image, tried on a unit 24 Dec 2026: claim `bank.minimal-image`.)
 *
 * Tried on a unit (24 Dec 2026): another rate (11025 Hz mono) plays at its own pitch; a stereo WAV written this way does
 * not (half pitch, channels mixed; the factory ROM's stereo samples must be marked by something not yet known), so
 * it is refused, as jtx-remote does (claim
 * `bank.stereo-or-rate`); the empty pads at level 0 are silent and the minimal image selects its Drum Set.
 */
import { DESC, FIXED_PITCH_BYTE, descriptor, pad as makePad, zone } from "../formats/keymap";
import { pyJson, pyList, pyRepr } from "../formats/pyjson";
import {
  BASS,
  KIT,
  PATTERN,
  Pattern,
  Program,
  SETUP,
  SONG,
  Song,
  allocate,
  captureFiles,
  checkImage,
  fileKey,
  padName,
  restoreMessages,
  setupFile,
} from "../formats/sr18file";
import { sampleBlob, wavInfo } from "../formats/wavread";
import { SECTOR, SoundRom, fixed2, sectors as sampleSectors, type Reader, type Sample } from "../rom/soundrom";
import { TOC_SECTOR, WriteError } from "../write/stub";
import { MIN_PER_SECTOR, fit } from "./slots";

export const PADS = 24; // 12 DRUMS + 12 PERC

export class BankError extends WriteError {
  constructor(msg: string) {
    super(msg);
    this.name = "BankError";
  }
}

/** A pad's WAV: `source` is its name as given (shown in bank.json), `bytes` the file. */
export interface PadSource {
  source: string;
  bytes: Uint8Array;
}

export interface PadPlan {
  pad: number; // 1-24 (1-12 DRUMS, 13-24 PERC)
  source: string;
  file: string; // its name in the build (slots.tsv's `file`): NN_name.wav
  bytes: number; // the sample record: 12-byte header + PCM
  rate: number;
  channels: number;
  frames: number;
  slot: string; // the factory sample it overwrites
  slot_bytes: number;
  host: string; // the factory sound re-pointed at it
}

export interface BankPlan {
  kit: number;
  name: string;
  pads: PadPlan[];
  empty_pads: number[];
  filler: string;
  bass: string;
  keymaps: [string, number, string][]; // [sound, flash, descriptor hex], one per host
  sectors: number[]; // every sound-ROM sector written, the sound directory last
  hosts: string[];
  damaged: string[]; // sounds not re-pointed whose keymap names an overwritten slot
  changed_kits: string[];
  pattern: boolean;
}

export const changedSounds = (p: BankPlan): string[] => [...new Set([...p.hosts, ...p.damaged])].sort(cmp);
export const minutes = (p: BankPlan): [number, number] => [p.sectors.length * MIN_PER_SECTOR[0], p.sectors.length * MIN_PER_SECTOR[1]];

/** Python's sorted() on strings: by code unit (the same as code point for the names a ROM holds). */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const hx = (n: number) => "0x" + n.toString(16);
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** The plan as data (bank.json's fields, in the Python's order). */
export function planDict(p: BankPlan): Record<string, unknown> {
  return {
    kit: p.kit,
    name: p.name,
    pads: p.pads.map((x) => ({ ...x })),
    empty_pads: p.empty_pads,
    filler: p.filler,
    bass: p.bass,
    keymaps: p.keymaps.map(([sound, a, h]) => ({ sound, flash: hx(a), descriptor: h })),
    sectors: p.sectors.map(hx),
    hosts: p.hosts,
    damaged: p.damaged,
    changed_kits: p.changed_kits,
    pattern: p.pattern,
    changed_sounds: changedSounds(p),
    minutes: minutes(p),
  };
}

/** A tab-separated file with a header row, as Python's csv.DictReader (no quoting is used in ours). */
export function readTsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.length);
  const head = (lines[0] ?? "").split("\t");
  return lines.slice(1).map((l) => {
    const cells = l.split("\t");
    return Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ""]));
  });
}

/**
 * {pad: WAV} from a folder's files: its `pads.tsv` (columns pad, file) if there is one, else its *.wav sorted by name
 * onto pads 1, 2, ... (`dir` is the folder's name, as the Python's paths show it).
 */
export function padsFromFiles(dir: string, files: Map<string, Uint8Array>): Map<number, PadSource> {
  const tsv = files.get("pads.tsv");
  const at = (name: string): PadSource => {
    const b = files.get(name);
    if (!b) throw new BankError(`${dir}/${name}: no such file`);
    return { source: `${dir}/${name}`, bytes: b };
  };
  if (tsv) {
    const out = new Map<number, PadSource>();
    for (const r of readTsv(new TextDecoder().decode(tsv))) out.set(parseInt(r.pad ?? "", 10), at(r.file ?? ""));
    return out;
  }
  const wavs = [...files.keys()].filter((n) => /.\.wav$/i.test(n)).sort(cmp);
  if (wavs.length > PADS) throw new BankError(`${dir}: ${wavs.length} WAVs, a Drum Set has ${PADS} pads (name them in pads.tsv)`);
  return new Map(wavs.map((n, i) => [i + 1, at(n)]));
}

export interface PlanOptions {
  kit?: number;
  name?: string;
  keepSounds?: string[];
  /** pad -> sample id: pins a pad's slot. Applied in insertion order. */
  override?: Map<number, string>;
  pattern?: boolean;
}

/** The plan for a Drum Set from `pads` over the factory sound ROM `read` reads (a dump in this browser). */
export async function planBank(read: Reader, pads: Map<number, PadSource>, opts: PlanOptions = {}): Promise<BankPlan> {
  const kit = opts.kit ?? 0;
  const pattern = opts.pattern ?? true;
  if (!pads.size) throw new BankError("no WAVs: give at least one pad");
  if (![...pads.keys()].every((p) => Number.isInteger(p) && p >= 1 && p <= PADS)) {
    throw new BankError(`pads are numbered 1-${PADS}: ${pyList([...pads.keys()].sort((a, b) => a - b))}`);
  }
  if (!(kit >= 0 && kit <= 99)) throw new BankError(`user Drum Set ${kit}: 0-99`);
  const name = [...(opts.name ?? "BANK").toUpperCase()].slice(0, 8).join("");
  if (!name || /[^\x00-\x7f]/.test(name)) throw new BankError("the Drum Set's name is 1-8 ASCII characters");
  const override = opts.override ?? new Map<number, string>();

  const rom = new SoundRom(read);
  const samples = new Map<string, Sample>();
  for (const s of await rom.samples()) samples.set(s.id, s);
  const sounds = new Map<string, string[]>();
  for (const s of await rom.sounds(true)) sounds.set(s.name, s.sampleIds);
  const keymapAt = await rom.keymaps();
  const kits = await rom.kits();
  const uses = new Map<string, string[]>();
  for (const [k, names] of kits) for (const n of names) (uses.get(n) ?? uses.set(n, []).get(n))?.push(k);

  const drumKits = [...kits].filter(([k]) => k.startsWith("drum:")).map(([, v]) => v);
  const bassKits = [...kits].filter(([k]) => k.startsWith("bass:")).map(([, v]) => v);
  const keepGiven = new Set(opts.keepSounds ?? []);
  const freeNames = [...sounds.keys()].filter((n) => !keepGiven.has(n));
  const firstKnown = (names: string[]) => names.find((n) => sounds.has(n)) ?? "";
  const filler = firstKnown([...drumKits.flat(), ...freeNames]);
  const bass = firstKnown(bassKits.flat()) || filler;
  if (!filler) throw new BankError("the sound ROM has no sounds");
  const keepSounds = new Set([...keepGiven, filler, bass]);
  for (const s of keepSounds) if (!sounds.has(s)) throw new BankError(`keep: no factory sound ${pyRepr(s)}`);
  const keep = new Set([...keepSounds].flatMap((s) => sounds.get(s) as string[]));

  const plan: BankPlan = {
    kit, name, pads: [], empty_pads: [], filler, bass, keymaps: [], sectors: [], hosts: [], damaged: [], changed_kits: [], pattern,
  };
  for (const [p, src] of [...pads].sort((a, b) => a[0] - b[0])) {
    const blob = sampleBlob(src.source, src.bytes, 2 ** 30);
    const [rate, channels, frames] = wavInfo(src.bytes);
    const base = src.source.split("/").pop() as string;
    if (channels !== 1) {
      throw new BankError(
        `pad ${p}: ${base} has ${channels} channels. A stereo file written this way played at half pitch ` +
          `with its channels mixed (tried on a unit, 24 Dec 2026): make it mono first`,
      );
    }
    plan.pads.push({
      pad: p, source: src.source, file: `${String(p).padStart(2, "0")}_${base}`, bytes: blob.length, rate, channels, frames,
      slot: "", slot_bytes: 0, host: "",
    });
  }
  for (let p = 1; p <= PADS; p++) if (!pads.has(p)) plan.empty_pads.push(p);

  // 1. slots: the pinned ones, then best fit for the rest
  const taken = new Set<string>();
  for (const [p, sid] of override) {
    const pp = plan.pads.find((x) => x.pad === p);
    if (!pp) throw new BankError(`slot for pad ${p}: that pad has no WAV`);
    const s = samples.get(sid);
    if (!s || keep.has(sid) || taken.has(sid)) throw new BankError(`pad ${p}: ${sid} is not a free factory sample`);
    if (s.length < pp.bytes) throw new BankError(`pad ${p}: ${pp.bytes} B does not fit ${sid}'s ${s.length} B`);
    pp.slot = sid;
    pp.slot_bytes = s.length;
    taken.add(sid);
  }
  const free = [...samples.values()]
    .filter((s) => !keep.has(s.id) && !taken.has(s.id))
    .map((s) => {
      const [a, b] = sampleSectors(s);
      const secs = new Set<number>();
      for (let x = a; x < b; x++) secs.add(x);
      return { id: s.id, length: s.length, sectors: secs };
    });
  const { placed, short } = fit(plan.pads.filter((p) => !p.slot).map((p) => [p.file, p.bytes] as [string, number]), free);
  if (short.length) throw new BankError("no factory slot big enough for " + short.map(([f, b]) => `${f} (${b} B)`).join(", "));
  for (const pl of placed) {
    const pp = plan.pads.find((x) => x.file === pl.file) as PadPlan;
    pp.slot = pl.id;
    pp.slot_bytes = pl.length;
  }

  // 2. hosts: fixed-pitch sounds, the ones the overwritten slots change anyway first
  const over = new Set(plan.pads.map((p) => p.slot));
  const damaged = new Set([...sounds].filter(([, ids]) => ids.some((i) => over.has(i))).map(([n]) => n));
  const fixed = new Set<string>();
  for (const n of sounds.keys()) {
    if (keepSounds.has(n)) continue;
    const km = await read(keymapAt.get(n) as number, DESC);
    if (km[FIXED_PITCH_BYTE] === 0) fixed.add(n);
  }
  const hosts = new Map<number, string>();
  for (const p of [...plan.pads].sort((a, b) => a.pad - b.pad)) {
    const used = new Set(hosts.values());
    const avail = [...fixed].filter((n) => !used.has(n));
    const own = avail.filter((n) => (sounds.get(n) as string[]).includes(p.slot)).sort(cmp);
    const other = avail.filter((n) => damaged.has(n)).sort(cmp);
    const rest = avail
      .filter((n) => !damaged.has(n))
      .sort((a, b) => (uses.get(a)?.length ?? 0) - (uses.get(b)?.length ?? 0) || cmp(a, b));
    const pick = own[0] ?? other[0] ?? rest[0];
    if (pick === undefined) throw new BankError(`pad ${p.pad}: no fixed-pitch factory sound left to host it`);
    hosts.set(p.pad, pick);
    p.host = pick;
    const at = keymapAt.get(pick) as number;
    plan.keymaps.push([pick, at, hex(descriptor([zone(p.slot)], await read(at, DESC)))]);
  }
  const hostNames = new Set(hosts.values());
  plan.hosts = [...hosts.values()].sort(cmp);
  plan.damaged = [...damaged].filter((n) => !hostNames.has(n)).sort(cmp);
  const changed = new Set([...hostNames, ...damaged]);
  plan.changed_kits = [...kits].filter(([, names]) => names.some((n) => changed.has(n))).map(([k]) => k).sort(cmp);

  const secs = new Set<number>();
  for (const p of plan.pads) {
    const [a, b] = sampleSectors(samples.get(p.slot) as Sample);
    for (let x = a; x < b; x++) secs.add(x * SECTOR);
  }
  for (const [, a] of plan.keymaps) {
    secs.add(Math.floor(a / SECTOR) * SECTOR);
    secs.add(Math.floor((a + DESC - 1) / SECTOR) * SECTOR);
  }
  plan.sectors = [...secs].filter((s) => s !== TOC_SECTOR).sort((a, b) => a - b);
  if (secs.has(TOC_SECTOR)) plan.sectors.push(TOC_SECTOR);
  return plan;
}

/** The user-memory files: Drum Set `kit` (drum kit and bass program) and, unless minimal, a pattern and a song. */
export function drumSet(plan: BankPlan): Map<string, Uint8Array> {
  const host = new Map(plan.pads.map((p) => [p.pad, p.host]));
  const pads = [];
  for (let k = 1; k <= PADS; k++) pads.push(host.has(k) ? makePad(host.get(k) as string) : makePad(plan.filler, 0));
  const kitProg = new Program(plan.name, pads);
  const bassProg = new Program(plan.name, [makePad(plan.bass, 99, 0, 24)], { npadsByte: 1, rec: 16 });
  const files = new Map<string, Uint8Array>([[fileKey(SETUP, 0), setupFile(null)]]);
  const problems: string[] = [];
  if (plan.pattern) {
    const pt = new Pattern({ name: plan.name, bars: 1, tempo: 120, kit: plan.kit, bass: plan.kit });
    const song = new Song(plan.name, 120, [{ pattern: plan.kit }]);
    problems.push(...pt.problems().map((x) => `pattern ${plan.kit}: ${x}`), ...song.problems().map((x) => `song ${plan.kit}: ${x}`));
    files.set(fileKey(PATTERN, plan.kit), pt.file());
    files.set(fileKey(SONG, plan.kit), song.file());
  }
  files.set(fileKey(KIT, plan.kit), kitProg.file());
  files.set(fileKey(BASS, plan.kit), bassProg.file());
  if (problems.length) throw new BankError("the unit would refuse this: " + problems.slice(0, 8).join("; "));
  return files;
}

export interface BankBuild {
  plan: BankPlan;
  /** The build folder: NN_name.wav, slots.tsv, keymaps_nor.tsv, restore.syx, bank.json, bank.txt. */
  files: Map<string, Uint8Array>;
  lines: string[];
  restore: { blocks: number; bytes: number };
}

/**
 * The build folder's files, as the Python writes them into `out` (its name shows in bank.txt's last line): the WAVs
 * renamed NN_name.wav, slots.tsv and keymaps_nor.tsv (what `install` reads), restore.syx (`restore`), bank.json (the
 * plan as data) and bank.txt (the summary lines it returns).
 */
export function writeBank(plan: BankPlan, wavs: Map<number, PadSource>, out = "out"): BankBuild {
  const enc = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  for (const p of plan.pads) files.set(p.file, (wavs.get(p.pad) as PadSource).bytes);
  const slots = ["file\tbytes\tslot\tslot_bytes\tpad\thost", ...plan.pads.map((p) => `${p.file}\t${p.bytes}\t${p.slot}\t${p.slot_bytes}\t${p.pad}\t${p.host}`)];
  files.set("slots.tsv", enc.encode(slots.join("\n") + "\n"));
  const km = ["sound\tflash\tsector\tdescriptor", ...plan.keymaps.map(([s, a, h]) => `${s}\t${hx(a)}\t${hx(Math.floor(a / SECTOR))}\t${h}`)];
  files.set("keymaps_nor.tsv", enc.encode(km.join("\n") + "\n"));
  const blocks = allocate(drumSet(plan));
  const bad = checkImage(blocks);
  if (bad.length) throw new BankError("the unit would refuse this: " + bad.slice(0, 8).join("; "));
  const msgs = restoreMessages(blocks);
  const syx = new Uint8Array(msgs.reduce((a, m) => a + m.length, 0));
  msgs.reduce((at, m) => (syx.set(m, at), at + m.length), 0);
  files.set("restore.syx", syx);
  const back = captureFiles(syx).get(fileKey(KIT, plan.kit));
  const want = plan.pads.length ? drumSet(plan).get(fileKey(KIT, plan.kit)) : undefined;
  if (!back || !want || Program.read(back).pads.map(padName).join() !== Program.read(want).pads.map(padName).join()) {
    throw new BankError("restore.syx does not read back as the Drum Set built");
  }
  const restore = { blocks: blocks.length, bytes: syx.length };
  files.set("bank.json", enc.encode(pyJson({ ...planDict(plan), restore }) + "\n"));
  const [lo, hi] = minutes(plan);
  const total = plan.pads.reduce((a, p) => a + p.bytes, 0);
  const lines = [
    `user Drum Set ${String(plan.kit).padStart(2, "0")} ${plan.name}: ${plan.pads.length} samples, ${fixed2(total / 1e6)} MB -> ` +
      `${plan.pads.length} factory slots; ${plan.sectors.length} sound-ROM sectors to write (about ${lo}-${hi} min)`,
  ];
  for (const p of [...plan.pads].sort((a, b) => a.pad - b.pad)) {
    lines.push(
      `  pad ${String(p.pad).padStart(2)} ${p.pad <= 12 ? "DRUM" : "PERC"} ${p.file.padEnd(28)} ${String(p.bytes).padStart(8)} B ` +
        `${p.rate} Hz ${p.channels}ch -> slot ${p.slot} (${p.slot_bytes} B), host ${p.host}`,
    );
  }
  if (plan.empty_pads.length) lines.push(`  empty pads (silent, ${plan.filler} at level 0): ${pyList(plan.empty_pads)}`);
  lines.push(`  sectors: ${plan.sectors.map(hx).join(" ")} (the sound directory last)`);
  const cs = changedSounds(plan);
  lines.push(
    `changes to the factory set (gone until the ROM is restored): ${cs.length} sounds (${plan.hosts.length} re-pointed, ` +
      `${plan.damaged.length} playing a new sample through their old keymap), ${plan.changed_kits.length} factory programs`,
  );
  lines.push(`  sounds: ${cs.join(", ")}`);
  lines.push(`  programs: ${plan.changed_kits.join(", ")}`);
  const shape = plan.pattern ? `pattern and song ${String(plan.kit).padStart(2, "0")} select it` : "minimal: setup and Drum Set only";
  lines.push(`restore.syx: ${restore.blocks} blocks (${shape}); it REPLACES every user pattern, song and Drum Set`);
  lines.push(`then: sr18 install ${out} --dump DUMP --go; sr18 restore ${out}/restore.syx --go; power-cycle`);
  files.set("bank.txt", enc.encode(lines.join("\n") + "\n"));
  return { plan, files, lines, restore };
}

/** `planBank` then `writeBank`. */
export async function buildBank(read: Reader, pads: Map<number, PadSource>, opts: PlanOptions = {}, out = "out"): Promise<BankBuild> {
  return writeBank(await planBank(read, pads, opts), pads, out);
}
