/**
 * The Demo unit's pads, with sound (W2). The Demo unit is a model of the SR-18, not its firmware: an emulator of the
 * SR-18's processor isn't practical here. When a pad goes down on it (from the Panel, or the whole panel the strip
 * opens), the page plays that pad's factory sound, read from a complete ROM backup in this browser (Backup & restore
 * makes or imports one); with none, a short click and the note `NO_ROM_NOTE`.
 *
 * Which sounds: the pattern the Demo unit's screen shows, Rock 1, names preset Drum Set 59 (Rock06) and preset bass
 * 29 (MiniBas1) in the one copy of it we have read (the studio's gear notes); a ROM without that many programs (the
 * Demo unit's own made-up ROM) gives its first ones. DRUMS plays the Drum Set's pads 1-12, PERC its pads 13-24 (a
 * drum-kit program holds 12 drums, then 12 percussion), BASS the bass program's one sound, at the sample's own pitch
 * on every pad (the Demo doesn't model the notes the bass pads play).
 *
 * The decoding and the AudioContext are the Sounds tab's (LibraryView.tsx `audioContext`, `pcmBuffer`, `playOver`):
 * nothing sounds before the page has had a user gesture, as browsers require.
 */
import { DumpReader, NUM_BANKS, dumpStatus, type Stores } from "../rom/dumpstore";
import { OpfsStores, opfsSupported } from "../rom/opfs";
import { PROGRAMS, REC, SoundRom, type ProgramKind, type Reader, type Sample } from "../rom/soundrom";
import type { SimSR18 } from "../sim/sim";
import { DEMO_LABEL } from "./connection";
import { audioContext, pcmBuffer, playOver } from "./LibraryView";
import { PADS } from "./panelLayout";

/** The preset Drum Set and bass the Demo unit's pattern (Rock 1) names. */
export const FACTORY_KIT = 59;
export const FACTORY_BASS = 29;

/** What the Panel says on the Demo unit when there is no complete ROM backup in this browser. */
export const NO_ROM_NOTE = "no sound ROM in this browser: import one (Backup & restore) to hear the demo";

/** Help's one line on the Demo unit (W2). */
export const DEMO_SOUND_HELP =
  "The Demo unit is not the real firmware: an emulator of the SR-18's processor isn't practical here, so it is a model that answers as a unit on V2.07 does.";

/** The layers as the pads play them (Setup.Bank). */
export const LAYER_WORDS = ["DRUMS", "PERC", "BASS"] as const;

const PAD_OF: ReadonlyMap<number, number> = new Map(PADS.map((p) => [p.code, p.pad]));

/** The program body as far as the 24 pads' sound names reach (byte 21 the pad count, names at 24 + 20k). */
const PADS_END = 24 + 24 * 20;

function u32(b: Uint8Array, at = 0): number {
  return ((b[at] as number) | ((b[at + 1] as number) << 8) | ((b[at + 2] as number) << 16) | ((b[at + 3] as number) << 24)) >>> 0;
}

function name8(b: Uint8Array): string {
  let s = "";
  for (const c of b) {
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

/** A program's name and its pads' sound names by position ("" for an empty pad); null when there is no such program. */
export interface ProgramPads {
  index: number;
  name: string;
  pads: string[];
}

/**
 * Program `index` of `kind` and the sound on each of its pads, in pad order (SoundRom.kits lists each sound once, so
 * it can't say which pad a sound is on). The table is read as SoundRom reads it.
 */
export async function programPads(read: Reader, kind: ProgramKind, index: number): Promise<ProgramPads | null> {
  const field = PROGRAMS[kind];
  const base = field + u32(await read(field, 4));
  const count = u32(await read(base, 4));
  if (!(index >= 0 && index < count)) return null;
  const rec = await read(base + 4 + index * REC, REC);
  const at = base + 4 + u32(rec, 0) + index * REC;
  const body = await read(at, PADS_END);
  const n = Math.min(body[21] as number, 24);
  const pads: string[] = [];
  for (let k = 0; k < n; k++) pads.push(name8(body.subarray(24 + k * 20, 24 + k * 20 + 8)));
  return { index, name: name8(rec.subarray(8, 16)), pads };
}

/** The first label in `stores` whose ROM backup holds all 32 banks (another unit's before the Demo unit's own), or null. */
export async function completeBackup(stores: Stores): Promise<string | null> {
  const labels = [...(await stores.labels())].sort((a, b) => Number(a === DEMO_LABEL) - Number(b === DEMO_LABEL));
  for (const l of labels) {
    try {
      if ((await dumpStatus(stores.open(l))).done === NUM_BANKS) return l;
    } catch {
      // a folder that can't be read is not a backup to play from
    }
  }
  return null;
}

/** The sounds the Demo unit's pads play, from a backup. */
export interface DemoKit {
  label: string;
  drumSet: ProgramPads;
  bass: ProgramPads | null;
  rom: SoundRom;
  /** sound name -> its first sample (as the Sounds tab's ▶ plays a sound). */
  sampleOf: Map<string, Sample>;
}

export async function loadDemoKit(stores: Stores, label: string): Promise<DemoKit | null> {
  const reader = await DumpReader.open(stores.open(label));
  const rom = new SoundRom(reader.read);
  const drumSet = (await programPads(reader.read, "drum", FACTORY_KIT)) ?? (await programPads(reader.read, "drum", 0));
  if (!drumSet) return null;
  const bass = (await programPads(reader.read, "bass", FACTORY_BASS)) ?? (await programPads(reader.read, "bass", 0));
  const byId = new Map((await rom.samples()).map((s) => [s.id, s]));
  const sampleOf = new Map<string, Sample>();
  for (const snd of await rom.sounds(true)) {
    const s = byId.get(snd.sampleIds[0] ?? "");
    if (s && !sampleOf.has(snd.name)) sampleOf.set(snd.name, s);
  }
  return { label, drumSet, bass, rom, sampleOf };
}

/** The sound pad `pad` (1-12) plays on `layer` (0 DRUMS, 1 PERC, 2 BASS), or null (an empty pad, no bass). */
export function padSound(kit: DemoKit, layer: number, pad: number): string | null {
  if (!(pad >= 1 && pad <= 12)) return null;
  const name = layer === 2 ? kit.bass?.pads[0] : kit.drumSet.pads[(layer === 1 ? 12 : 0) + pad - 1];
  return name || null;
}

/** Where a pad's sound goes: the page's AudioContext; the tests pass their own. Each returns false if nothing sounded. */
export interface PadOut {
  sample(key: string, s: Sample, pcm: Uint8Array): boolean;
  click(): boolean;
}

/** The AudioContext, through the Sounds tab's code; buffers kept per sample. */
export function webAudioOut(): PadOut {
  const bufs = new Map<string, AudioBuffer | null>();
  let clickBuf: AudioBuffer | null = null;
  return {
    sample(key, s, pcm) {
      const ctx = audioContext();
      if (!ctx) return false;
      if (!bufs.has(key)) bufs.set(key, pcmBuffer(ctx, s, pcm));
      return playOver(bufs.get(key) ?? null);
    },
    click() {
      const ctx = audioContext();
      if (!ctx) return false;
      if (!clickBuf) {
        // 4 ms: a single sharp tick, fading out
        const n = Math.max(1, Math.round(ctx.sampleRate * 0.004));
        clickBuf = ctx.createBuffer(1, n, ctx.sampleRate);
        const d = clickBuf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (i % 2 ? -0.5 : 0.5) * (1 - i / n);
      }
      return playOver(clickBuf);
    },
  };
}

export type DemoSoundState =
  | { kind: "looking" }
  | { kind: "rom"; label: string; drumSet: string; bass: string | null }
  | { kind: "none"; why: string | null };

/** What the last pad played: its pad and layer, and the sound (null: the click). */
export interface PadHeard {
  pad: number;
  layer: number;
  sound: string | null;
}

/**
 * The Demo unit's pad sounds for one set of stores: finds a complete backup once (`refresh` looks again), then plays
 * each pad from it (PCM read once per sample and kept), or clicks.
 */
export class DemoSound {
  state: DemoSoundState = { kind: "looking" };
  last: PadHeard | null = null;
  private kit: DemoKit | null = null;
  private loading: Promise<void> | null = null;
  private pcm = new Map<string, Promise<Uint8Array | null>>();
  private watchers = new Set<() => void>();

  constructor(
    readonly stores: Stores | null,
    readonly out: PadOut = webAudioOut(),
  ) {}

  /** Told on every change of `state` or `last`; returns an unsubscribe. */
  watch(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  private tell(): void {
    for (const fn of this.watchers) fn();
  }

  /** Look for a complete backup (again). */
  refresh(): Promise<void> {
    this.loading = this.find();
    return this.loading;
  }

  private ready(): Promise<void> {
    return (this.loading ??= this.find());
  }

  private async find(): Promise<void> {
    this.state = { kind: "looking" };
    this.tell();
    this.kit = null;
    this.pcm.clear();
    let label: string | null = null;
    try {
      label = this.stores ? await completeBackup(this.stores) : null;
      const kit = label ? await loadDemoKit(this.stores as Stores, label) : null;
      this.kit = kit;
      this.state = kit
        ? { kind: "rom", label: kit.label, drumSet: kit.drumSet.name, bass: kit.bass?.name ?? null }
        : { kind: "none", why: label ? `the backup “${label}” holds no Drum Set` : null };
    } catch (e) {
      this.state = { kind: "none", why: `the backup “${label ?? "?"}” couldn't be read (${e instanceof Error ? e.message : String(e)})` };
    }
    this.tell();
  }

  private samplePcm(s: Sample): Promise<Uint8Array | null> {
    let p = this.pcm.get(s.id);
    if (!p) {
      const kit = this.kit as DemoKit;
      p = kit.rom.samplePcm({ ...s }).then(
        ([, pcm]) => pcm,
        () => null,
      );
      this.pcm.set(s.id, p);
    }
    return p;
  }

  /** Pad `pad` went down on `layer`: its factory sound, or the click. What sounded ("click" also when no sound). */
  async press(layer: number, pad: number): Promise<"sample" | "click"> {
    await this.ready();
    const kit = this.kit;
    const name = kit ? padSound(kit, layer, pad) : null;
    const s = name ? kit?.sampleOf.get(name) : undefined;
    const pcm = s ? await this.samplePcm(s) : null;
    if (s && pcm && pcm.length) {
      this.out.sample(s.id, s, pcm);
      this.last = { pad, layer, sound: name };
      this.tell();
      return "sample";
    }
    this.out.click();
    this.last = { pad, layer, sound: null };
    this.tell();
    return "click";
  }
}

/** Play `sound` on every pad that goes down on `sim`; returns the unsubscribe. */
export function attachDemoSound(sim: SimSR18, sound: DemoSound): () => void {
  return sim.onKey((code, down) => {
    const pad = PAD_OF.get(code);
    if (down && pad !== undefined) void sound.press(sim.selectedLayer(), pad);
  });
}

/** The browser's own ROM backups, when the page isn't handed its stores (OPFS: the same files the page keeps). */
export function pageStores(): Stores | null {
  return opfsSupported() ? new OpfsStores() : null;
}
