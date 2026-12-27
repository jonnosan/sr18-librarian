/**
 * The factory samples, sounds and kits: from a ROM backup in this browser, or, slowly, from the unit itself. A playing
 * unit re-latches the flash bank under a read, so a live read asks the run flag before, at most once a second meanwhile,
 * and after.
 */
import { NoAnswer, Refused } from "jtx-panel-kit/core/session";
import { DumpEOF, DumpReader } from "../rom/dumpstore";
import { type Sample, SoundRom, type Sound, sampleUsers, soundKits } from "../rom/soundrom";
import { letGoOf } from "../rom/files";
import { UnitPlaying, checkedReader, whileStopped } from "../write/panel";
import { type Unit, errorText } from "../unit";
import type { Place } from "./job";

export interface Library {
  samples: Sample[];
  sounds: Sound[];
  kits: Map<string, string[]>;
  /** which sounds use a sample, and which kits a sound */
  users: Map<string, string[]>;
  inKits: Map<string, string[]>;
  byId: Map<string, Sample>;
  /** read from the unit itself */
  live: boolean;
  /** one sample's header and its 16-bit PCM; `UnitPlaying` from a live one while the unit plays */
  pcm(s: Sample): Promise<[Sample, Uint8Array]>;
}
/** Why a library couldn't be read. `playing`: press STOP, then again. */
export type LibraryEnd = { library: Library } | { why: string; playing?: boolean };

async function lists(rom: SoundRom): Promise<Omit<Library, "live" | "pcm">> {
  const samples = await rom.samples(true);
  const sounds = await rom.sounds(true);
  const kits = await rom.kits();
  return { samples, sounds, kits, users: await sampleUsers(rom, sounds), inKits: soundKits(kits), byId: new Map(samples.map((s) => [s.id, s])) };
}

export async function fromBackup(p: Pick<Place, "stores" | "label">): Promise<LibraryEnd> {
  const store = p.stores.open(p.label);
  try {
    const { read } = await DumpReader.open(store);
    const rom = new SoundRom(read);
    return { library: { ...(await lists(rom)), live: false, pcm: (s) => rom.samplePcm({ ...s }) } };
  } catch (e) {
    return {
      why: e instanceof DumpEOF
        ? `The backup “${p.label}” does not reach that far yet (${e.message}): the lists need every sample's header. Finish it in Backup & restore first.`
        : `Could not read the backup: ${errorText(e)}`,
    };
  } finally {
    await letGoOf(store);
  }
}

export async function fromUnit(unit: Unit, o: { stop: AbortSignal; progress(bytes: number, seconds: number): void }): Promise<LibraryEnd> {
  const t0 = performance.now();
  let bytes = 0, listing = true;
  const { driver: d } = unit;
  const rom = new SoundRom(checkedReader(d, async (off, n) => {
    if (listing && o.stop.aborted) throw new Error("stopped");
    const out = await d.readFlash(off, n);
    bytes += out.length;
    o.progress(bytes, (performance.now() - t0) / 1000);
    return out;
  }));
  try {
    const got = await unit.job("the unit's lists of sounds are being read", () => whileStopped(d, () => lists(rom)));
    listing = false;
    return { library: { ...got, live: true, pcm: (s) => unit.job("a sample is being read from the unit", () => whileStopped(d, () => rom.samplePcm({ ...s }))) } };
  } catch (e) {
    if (e instanceof UnitPlaying) return { why: "Not read: the unit is playing.", playing: true };
    return { why: e instanceof Refused || e instanceof NoAnswer ? errorText(e) : `Stopped: ${errorText(e)}` };
  }
}
