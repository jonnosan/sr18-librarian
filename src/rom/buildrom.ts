/**
 * A synthetic sound ROM, built from a spec: the TOC fields, the sample / sound / program tables (records, then the
 * bodies right after them), and each sample's header and PCM. It is the layout jtx-remote's tests build
 * (`tests/test_sr18.py` `_build_rom`); vectors/gen_vectors.py `build_rom` makes the same bytes from the same spec,
 * and the vectors check it. The Demo unit carries one (`demoRomSpec`): made-up sounds, no Alesis bytes.
 */
import { MULTISAMPLES, PATTERNS, PROGRAMS, REC, SAMPLES, SONGS, HDR, type ProgramKind } from "./soundrom";

export interface PatternSpec {
  n: number;
  mul: number;
  add: number;
}

export interface RomSpec {
  size: number;
  tables: Record<"samples" | "sounds" | "patterns" | "songs" | ProgramKind, number>;
  patterns: number;
  songs: number;
  samples: {
    id: string;
    at: number;
    frames: number;
    rate: number;
    channels: number;
    loop: number | null;
    pcm: PatternSpec | Uint8Array;
    length?: number;
  }[];
  /** `pitched`: keymap byte 290 = 1 (not fixed pitch). */
  sounds: { name: string; zones: string[]; pitched?: boolean }[];
  programs: Record<ProgramKind, { name: string; npads: number; pads: string[] }[]>;
}

const DESC = 0x124;
const BODY = 0x1f8;

export function patternBytes(p: PatternSpec): Uint8Array {
  const out = new Uint8Array(p.n);
  for (let i = 0; i < p.n; i++) out[i] = (i * p.mul + p.add) & 0xff;
  return out;
}

function le(v: number, n: number): number[] {
  const x = v >>> 0;
  return [x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff].slice(0, n);
}

function name8(s: string): number[] {
  const out = new Array<number>(8).fill(0);
  for (let i = 0; i < Math.min(8, s.length); i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function buildRom(spec: RomSpec): Uint8Array {
  const img = new Uint8Array(spec.size).fill(0xff);
  const put = (off: number, data: ArrayLike<number>) => img.set(data, off);
  const field = (addr: number, base: number) => put(addr, le(base - addr, 4));
  const table = (fld: number, base: number, entries: [string, number, number][]) => {
    field(fld, base);
    put(base, le(entries.length, 4));
    entries.forEach(([nm, at, ln], i) => put(base + 4 + i * REC, [...le(at - (base + 4) - i * REC, 4), ...le(ln, 4), ...name8(nm)]));
  };
  const t = spec.tables;
  let ents: [string, number, number][] = [];
  for (const s of spec.samples) {
    const pcm = s.pcm instanceof Uint8Array ? s.pcm : patternBytes(s.pcm);
    put(s.at, [...le(s.frames, 4), ...le(s.rate, 2), s.channels, 2, ...le(s.loop === null ? 0xffffffff : s.loop, 4)]);
    put(s.at + HDR, pcm);
    ents.push([s.id, s.at, s.length ?? HDR + pcm.length]);
  }
  table(SAMPLES, t.samples, ents);
  ents = [];
  spec.sounds.forEach((snd, i) => {
    const at = t.sounds + 4 + spec.sounds.length * REC + i * DESC;
    const km = new Uint8Array(DESC);
    snd.zones.forEach((sid, z) => km.set(name8(sid), z * 18));
    if (snd.pitched) km[290] = 1;
    put(at, km);
    ents.push([snd.name, at, DESC]);
  });
  table(MULTISAMPLES, t.sounds, ents);
  for (const kind of ["aux", "bass", "drum"] as const) {
    const progs = spec.programs[kind];
    ents = [];
    progs.forEach((p, i) => {
      const at = t[kind] + 4 + progs.length * REC + i * BODY;
      const body = new Uint8Array(BODY);
      body[21] = p.npads;
      p.pads.slice(0, 24).forEach((nm, k) => body.set(name8(nm), 24 + k * 20));
      put(at, body);
      ents.push([p.name, at, BODY]);
    });
    table(PROGRAMS[kind], t[kind], ents);
  }
  field(PATTERNS, t.patterns);
  put(t.patterns, le(spec.patterns, 4));
  field(SONGS, t.songs);
  put(t.songs, le(spec.songs, 4));
  return img;
}

// -- the Demo unit's sound ROM: a few synthesised drums, made in code ------------------------------------------
const RATE = 22050;

/** A deterministic noise source (an LCG), so the demo ROM is the same bytes every time. */
function lcg(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 0x100000000 - 0.5;
  };
}

function pcm16(xs: Float32Array): Uint8Array {
  const out = new Uint8Array(xs.length * 2);
  for (let i = 0; i < xs.length; i++) {
    const v = Math.max(-32768, Math.min(32767, Math.round((xs[i] as number) * 32767)));
    out[2 * i] = v & 0xff;
    out[2 * i + 1] = (v >> 8) & 0xff;
  }
  return out;
}

type Voice = (t: number, i: number, noise: () => number) => number;

function synth(secs: number, seed: number, f: Voice): Uint8Array {
  const n = Math.round(secs * RATE);
  const xs = new Float32Array(n);
  const noise = lcg(seed);
  for (let i = 0; i < n; i++) xs[i] = f(i / RATE, i, noise);
  return pcm16(xs);
}

const env = (t: number, k: number) => Math.exp(-t * k);
const TAU = 2 * Math.PI;

/** The demo's voices: id, seconds, loop frame (null for none), the voice. */
const VOICES: [string, number, number | null, Voice][] = [
  ["de000001", 0.4, null, (t) => 0.9 * env(t, 9) * Math.sin(TAU * (45 * t + 60 * (1 - env(t, 30)) / 30))],
  ["de000002", 0.3, null, (t) => 0.8 * env(t, 6) * Math.sin(TAU * (55 * t + 160 * (1 - env(t, 40)) / 40))],
  ["de000003", 0.25, null, (t, _i, nz) => env(t, 18) * (0.5 * Math.sin(TAU * 190 * t) + 0.6 * nz())],
  ["de000004", 0.22, null, (t, _i, nz) => env(t, 14) * (0.3 * Math.sin(TAU * 230 * t) + 0.8 * nz())],
  ["de000005", 0.06, null, (t, _i, nz) => 0.6 * env(t, 70) * nz()],
  ["de000006", 0.5, null, (t, _i, nz) => 0.5 * env(t, 6) * nz()],
  ["de000007", 0.3, null, (t, _i, nz) => {
    const burst = (s: number) => (t >= s ? env(t - s, 60) : 0);
    return 0.7 * nz() * (burst(0) + burst(0.012) + burst(0.024) + 0.6 * (t >= 0.036 ? env(t - 0.036, 12) : 0));
  }],
  ["de000008", 0.35, null, (t) => 0.8 * env(t, 8) * Math.sin(TAU * (110 * t + 40 * (1 - env(t, 20)) / 20))],
  ["de000009", 0.08, null, (t) => 0.7 * env(t, 50) * Math.sin(TAU * 1700 * t)],
  ["de00000a", 0.25, null, (t) => 0.5 * env(t, 10) * (Math.sign(Math.sin(TAU * 560 * t)) + Math.sign(Math.sin(TAU * 845 * t))) / 2],
  ["de00000b", 0.6, 2205, (t) => 0.5 * Math.min(1, t * 200) * (2 * ((55 * t) % 1) - 1)],
  ["de00000c", 0.6, 2205, (t) => 0.5 * Math.min(1, t * 200) * (2 * ((82.41 * t) % 1) - 1)],
  ["de00000d", 0.9, null, (t, _i, nz) => 0.35 * env(t, 2.5) * (nz() + 0.3 * Math.sin(TAU * 5200 * t))],
  ["de00000e", 0.5, null, (t) => 0.6 * env(t, 5) * Math.sin(TAU * 880 * t + 2 * env(t, 8) * Math.sin(TAU * 1320 * t))],
];

/**
 * 14 samples (22050 Hz mono, from 1 to 40 KB), 12 sounds, 6 programs. The samples are spread over the first three
 * banks, one across the bank 0 / bank 1 edge, so the Library reads across banks as it does on a real dump.
 */
export function demoRomSpec(): RomSpec {
  const samples: RomSpec["samples"] = [];
  let at = 0x90000;
  VOICES.forEach(([id, secs, loop, voice], k) => {
    if (k === 6) at = 0xff000; // this one runs across the bank edge
    if (k === 9) at = 0x210000; // and these sit in bank 2
    const pcm = synth(secs, 0x5eed + k, voice);
    samples.push({ id, at, frames: pcm.length / 2, rate: RATE, channels: 1, loop, pcm });
    at += HDR + pcm.length + 0x100;
  });
  const sounds = [
    ["DemoKik1", ["de000001"]],
    ["DemoKik2", ["de000002", "de000001"]],
    ["DemoSnr1", ["de000003"]],
    ["DemoSnr2", ["de000004", "de000003"]],
    ["DemoHat", ["de000005"]],
    ["DemoOHat", ["de000006"]],
    ["DemoClap", ["de000007"]],
    ["DemoTom", ["de000008"]],
    ["DemoRim", ["de000009", "de00000a"]],
    ["DemoBas1", ["de00000b", "de00000c"]],
    ["DemoCrsh", ["de00000d"]],
    ["DemoBell", ["de00000e"]],
  ].map(([name, zones]) => ({ name: name as string, zones: zones as string[] }));
  const drums = ["DemoKik1", "DemoSnr1", "DemoHat", "DemoOHat", "DemoClap", "DemoTom", "DemoRim", "DemoCrsh"];
  return {
    size: 0x240000,
    tables: { samples: 0x81000, sounds: 0x82000, patterns: 0x83000, songs: 0x83200, aux: 0x83300, bass: 0x83400, drum: 0x84000 },
    patterns: 12,
    songs: 4,
    samples,
    sounds,
    programs: {
      aux: [{ name: "DemoAux", npads: 2, pads: ["DemoBell", "DemoRim"] }],
      bass: [
        { name: "DemoBass", npads: 1, pads: ["DemoBas1"] },
        { name: "DemoSub", npads: 1, pads: ["DemoBas1"] },
      ],
      drum: [
        { name: "DemoKit1", npads: 8, pads: drums },
        { name: "DemoKit2", npads: 8, pads: ["DemoKik2", "DemoSnr2", "DemoHat", "DemoOHat", "DemoClap", "DemoTom", "DemoBell", "DemoCrsh"] },
        { name: "DemoKit3", npads: 4, pads: ["DemoKik1", "DemoSnr2", "DemoHat", "DemoRim"] },
      ],
    },
  };
}
