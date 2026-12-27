/** What the Demo unit plays on the pads of a Drum Set that was written to it. Until it is switched off and on its sample memory still holds the factory
 *  samples, as a real unit's does; after that each pad must play the owner's file, byte for byte. */
import { KIT, Program, fileKey, padName } from "../formats/sr18file";
import { readWav } from "../formats/wavread";
import { type Sample, SoundRom } from "../rom/soundrom";
import type { DrumSetBuild } from "../tasks/files";
import type { SimSR18 } from "./sim";

export interface Heard { text: string; ok: boolean; sample?: [Sample, Uint8Array] }
export async function heardOn(sim: SimSR18, b: Pick<DrumSetBuild, "pads" | "kit" | "name">): Promise<Heard[]> {
  const rom = new SoundRom(sim.heard), sounds = new Map((await rom.sounds()).map((s) => [s.name, s.sampleIds])), samples = new Map((await rom.samples()).map((s) => [s.id, s])), out: Heard[] = [];
  for (const p of b.pads) {
    const zones = sounds.get(p.host) ?? [], s = samples.get(p.slot), want = readWav(p.wav);
    if (!s || zones.length !== 1 || zones[0] !== p.slot) {
      out.push({ text: `Pad ${p.pad}: ${p.host} still plays ${zones.join(", ") || "nothing"} (the factory sample)`, ok: false });
      continue;
    }
    const [h, pcm] = await rom.samplePcm({ ...s }), ok = h.rate === want.rate && h.channels === want.channels && pcm.length === want.pcm.length && pcm.every((v, i) => v === want.pcm[i]);
    out.push({ text: `Pad ${p.pad}: ${p.host} plays ${ok ? "your sample" : "still the factory sample"} (${h.rate} Hz, ${h.channels === 1 ? "mono" : `${h.channels} channels`}, ${h.nsamples} frames)`, ok, sample: [h, pcm] });
  }
  const f = sim.userFiles().get(fileKey(KIT, b.kit)), no = `User Drum Set ${String(b.kit).padStart(2, "0")}`;
  if (!f) return [...out, { text: `${no}: not in the user memory yet`, ok: false }];
  const kit = Program.read(f), used = kit.pads.filter((x) => x.level > 0);
  return [...out, { text: `${no}: ${kit.name}, ${used.length} pads playing (${used.map(padName).join(", ")})`, ok: kit.name === b.name }];
}
