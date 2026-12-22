/**
 * Decode the SR-18 factory sound ROM (the banked parallel NOR) through a byte reader: a dump in this browser
 * (`DumpReader.read`) or the unit itself (`SR18.readFlash`, slow). Read-only.
 *
 * The resource directory (TOC) at flash 0x80000 indexes the factory samples (raw PCM, named by an 8-hex-digit id),
 * sounds (multisamples: the named, playable units built from samples), patterns, songs and the drum-kit, bass and
 * aux programs. Port of jtx-remote `sr18_soundrom.SoundRom`, and of the `catalogue` lines of `sr18_cli`; the parity
 * vectors in vectors/soundrom.json hold both to the Python. Format write-up:
 * https://github.com/jonnosan/jtx-undocumented-midi-details/blob/main/sr18/sound-rom.md
 */
export type Reader = (off: number, n: number) => Promise<Uint8Array>;

export const TOC_AT = 0x80000;
export const SECTOR = 0x20000;
export const REC = 16; // a table record: u32 offset, u32 length, char name[8]
export const HDR = 12; // a sample's inline header
export const SAMPLES = 0x80084;
export const MULTISAMPLES = 0x80054;
export const PATTERNS = 0x80064;
export const SONGS = 0x80094;
export const PROGRAMS = { aux: 0x80004, bass: 0x80014, drum: 0x80034 } as const;
export type ProgramKind = keyof typeof PROGRAMS;
const KM = 0x124; // a sound's keymap bytes
const PROGRAM_BODY = 0x1f8;

export interface Sample {
  index: number;
  id: string;
  /** Absolute NOR offset of the sample (its 12-byte header, then PCM). */
  flash: number;
  /** Record length: header + PCM bytes. */
  length: number;
  nsamples: number | null;
  rate: number | null;
  channels: number | null;
  /** Loop start frame, or null for no loop. */
  loop: number | null;
}

export interface Sound {
  index: number;
  name: string;
  sampleIds: string[];
}

export function seconds(s: Sample): number | null {
  return !(s.nsamples && s.rate) ? null : s.nsamples / s.rate;
}

/** The 128 KB sectors a sample occupies, as [start, stop). */
export function sectors(s: Sample): [number, number] {
  return [Math.floor(s.flash / SECTOR), Math.floor((s.flash + s.length - 1) / SECTOR) + 1];
}

function u32(b: Uint8Array, at = 0): number {
  return ((b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16) | ((b[at + 3] as number) << 24)) >>> 0;
}

function u16(b: Uint8Array, at = 0): number {
  return (b[at] as number) | ((b[at + 1] as number) << 8);
}

/** Python's raw.split(b"\0")[0].decode("latin1"). */
function name(raw: Uint8Array): string {
  let s = "";
  for (const c of raw) {
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

export class SoundRom {
  constructor(readonly read: Reader) {}

  private async u32(off: number): Promise<number> {
    return u32(await this.read(off, 4));
  }

  /** A table's base: its TOC field address plus the self-relative offset stored there. */
  private async tableBase(field: number): Promise<number> {
    return field + (await this.u32(field));
  }

  private async records(field: number): Promise<{ i: number; off: number; length: number; name: string; at: number }[]> {
    const base = await this.tableBase(field);
    const count = await this.u32(base);
    const blob = await this.read(base + 4, count * REC);
    const out = [];
    for (let i = 0; i < count; i++) {
      const off = u32(blob, i * REC);
      out.push({
        i,
        off,
        length: u32(blob, i * REC + 4),
        name: name(blob.subarray(i * REC + 8, i * REC + 16)),
        at: base + 4 + off + i * REC,
      });
    }
    return out;
  }

  /** How many of each resource the TOC holds. */
  async counts(): Promise<{ samples: number; sounds: number; patterns: number; songs: number; programs: number }> {
    const n = async (f: number) => this.u32(await this.tableBase(f));
    let programs = 0;
    for (const f of Object.values(PROGRAMS)) programs += await n(f);
    return { samples: await n(SAMPLES), sounds: await n(MULTISAMPLES), patterns: await n(PATTERNS), songs: await n(SONGS), programs };
  }

  /** Every raw sample; with `detail`, each 12-byte header read too (one small read per sample). */
  async samples(detail = false): Promise<Sample[]> {
    const out: Sample[] = [];
    for (const r of await this.records(SAMPLES)) {
      const s: Sample = { index: r.i, id: r.name, flash: r.at, length: r.length, nsamples: null, rate: null, channels: null, loop: null };
      if (detail) readHeader(s, await this.read(r.at, HDR));
      out.push(s);
    }
    return out;
  }

  /** Every sound (multisample); with `withSamples`, each keymap read and the sample ids it uses listed. */
  async sounds(withSamples = true): Promise<Sound[]> {
    const ids = withSamples ? new Set((await this.samples()).map((s) => s.id)) : new Set<string>();
    const out: Sound[] = [];
    for (const r of await this.records(MULTISAMPLES)) {
      const sampleIds: string[] = [];
      if (withSamples) {
        const desc = await this.read(r.at, KM);
        for (let z = 0; z < 16; z++) {
          const sid = name(desc.subarray(z * 18, z * 18 + 8));
          if (ids.has(sid) && !sampleIds.includes(sid)) sampleIds.push(sid);
        }
      }
      out.push({ index: r.i, name: r.name, sampleIds });
    }
    return out;
  }

  /**
   * Sound name -> the absolute flash address of its keymap (the 0x124-byte descriptor: 16 zones of 18 bytes, then
   * the sound's own bytes; byte 290 is 0 for a fixed-pitch sound). A repeated name keeps the last address, as the
   * Python's dict does.
   */
  async keymaps(): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const r of await this.records(MULTISAMPLES)) out.set(r.name, r.at);
    return out;
  }

  /** Program (kit / bass / aux) -> the sound names on its pads, keyed `drum:Ambient`, `bass:ElecBas1`, …, in order. */
  async kits(): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const [kind, field] of Object.entries(PROGRAMS)) {
      for (const r of await this.records(field)) {
        const body = await this.read(r.at, PROGRAM_BODY);
        const npads = body[21] as number;
        const sounds: string[] = [];
        for (let k = 0; k < Math.min(npads, 24); k++) {
          const nm = name(body.subarray(24 + k * 20, 24 + k * 20 + 8));
          if (nm && !sounds.includes(nm)) sounds.push(nm);
        }
        out.set(`${kind}:${r.name}`, sounds);
      }
    }
    return out;
  }

  /** A sample's header (filled into `sample`) and its raw PCM bytes. */
  async samplePcm(sample: Sample): Promise<[Sample, Uint8Array]> {
    const data = await this.read(sample.flash, sample.length);
    readHeader(sample, data);
    const n = (sample.nsamples as number) * (sample.channels as number) * 2;
    return [sample, data.slice(HDR, HDR + n)];
  }
}

function readHeader(s: Sample, h: Uint8Array): void {
  s.nsamples = u32(h, 0);
  s.rate = u16(h, 4);
  s.channels = h[6] as number;
  const loop = u32(h, 8);
  s.loop = loop === 0xffffffff ? null : loop;
}

/** sample id -> the names of the sounds that use it (jtx-remote `rom_sample_users`). */
export async function sampleUsers(rom: SoundRom, sounds?: Sound[]): Promise<Map<string, string[]>> {
  const users = new Map<string, string[]>();
  for (const s of sounds ?? (await rom.sounds(true))) {
    for (const sid of s.sampleIds) {
      const u = users.get(sid);
      if (u) u.push(s.name);
      else users.set(sid, [s.name]);
    }
  }
  return users;
}

/** sound name -> the programs that have it on a pad. */
export function soundKits(kits: Map<string, string[]>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [k, sounds] of kits) {
    for (const s of sounds) {
      const u = out.get(s);
      if (u) u.push(k);
      else out.set(s, [k]);
    }
  }
  return out;
}

/** Python's f"{x:.2f}": as toFixed, but an exact tie goes to the even digit. */
export function fixed2(x: number): string {
  const j = x * 8;
  if (Number.isInteger(j) && j % 2 !== 0) {
    const lo = Math.floor(x * 100);
    const n = lo % 2 === 0 ? lo : lo + 1;
    return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
  }
  return x.toFixed(2);
}

const hex = (n: number) => "0x" + n.toString(16);

/** The lines `jtx-remote sr18 catalogue [flags]` prints (a TSV with a header row, or the counts sentence). */
export async function catalogueLines(rom: SoundRom, flags: string[]): Promise<string[]> {
  const has = (f: string) => flags.includes(f);
  if (has("--samples")) {
    const detail = has("--detail");
    const usage = has("--usage") ? await sampleUsers(rom) : null;
    const samples = await rom.samples(detail);
    const lines = [
      "sample_id\tlength\tsectors" + (detail ? "\trate\tseconds\tchannels\tloop" : "") + (usage ? "\tn_sounds\tused_by" : ""),
    ];
    for (const s of samples) {
      const [a, b] = sectors(s);
      const row = [s.id, String(s.length), `${hex(a)}-${hex(b - 1)}`];
      if (detail) {
        const sec = seconds(s);
        row.push(String(s.rate), sec ? fixed2(sec) : "", String(s.channels), s.loop === null ? "" : String(s.loop));
      }
      if (usage) {
        const u = usage.get(s.id) ?? [];
        row.push(String(u.length), u.join(","));
      }
      lines.push(row.join("\t"));
    }
    return lines;
  }
  if (has("--kits")) {
    const kits = await rom.kits();
    return ["kit\tn_sounds\tsounds", ...[...kits].map(([k, v]) => `${k}\t${v.length}\t${v.join(",")}`)];
  }
  if (has("--sounds")) {
    const sounds = await rom.sounds(has("--usage"));
    return ["sound\tn_samples\tsample_ids", ...sounds.map((s) => `${s.name}\t${s.sampleIds.length}\t${s.sampleIds.join(",")}`)];
  }
  const c = await rom.counts();
  return [
    `SR-18 sound ROM: ${c.samples} samples, ${c.sounds} sounds, ${c.programs} programs ` +
      `(${c.patterns} patterns, ${c.songs} songs). ` +
      `Use --samples / --sounds / --kits [--usage] [--detail] [--tsv FILE] for the lists.`,
  ];
}
