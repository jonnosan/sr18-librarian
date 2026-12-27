/** The Sounds tab: the lists, what is heard, and what is saved. */
import { saveFile } from "jtx-panel-kit/files/save";
import { play, tellPlaying } from "../audio";
import { sampleWav } from "../formats/wav";
import { type Library, fromBackup, fromUnit } from "../jobs/library";
import { type Sample, SoundRom, type Sound, catalogueLines } from "../rom/soundrom";
import { DumpReader } from "../rom/dumpstore";
import { tarParts } from "../rom/tar";
import { UnitPlaying, whileStopped } from "../write/panel";
import { errorText } from "../unit";
import { Task } from "./task";

export type List = "sounds" | "samples" | "kits";
/** a sound's name as part of a file's: no signs that a file system refuses */
const fileSafe = (name: string) => name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_") || "sound";

export class Sounds extends Task<Sounds> {
  library: Library | null = null;
  /** where it is from, in words */
  source = "";
  list: List = "sounds";
  filter = "";
  all = false;
  busy = "";
  why = "";
  /** the unit played: press STOP, and again */
  playing = false;
  /** the sample that is heard now */
  sounding: string | null = null;
  private stopper = new AbortController();
  private from: { label: string } | null = null;

  listen(): this {
    tellPlaying((sounding) => this.set({ sounding }));
    return this;
  }
  /** Reading the unit: it can be stopped. */
  get live() {
    return !!this.busy && this.busy.startsWith("Reading the unit");
  }
  async open(label: string): Promise<void> {
    if (this.busy) return;
    this.set({ busy: "Reading the backup…", why: "", playing: false });
    const got = await fromBackup({ stores: this.m.stores, label });
    this.from = { label };
    this.set({ busy: "", ...("library" in got ? { library: got.library, source: `the backup “${label}” in this browser` } : { why: got.why }) });
  }
  async read(): Promise<void> {
    const { unit, mode } = this.m;
    if (!unit || this.busy) return;
    this.stopper = new AbortController();
    this.set({ busy: "Reading the unit…", why: "", playing: false });
    const got = await fromUnit(unit, { stop: this.stopper.signal, progress: (bytes, s) => this.set({ busy: `Reading the unit… ${(bytes / 1024).toFixed(1)} KB in ${Math.round(s)} s` }) });
    this.from = null;
    this.set({ busy: "", ...("library" in got ? { library: got.library, source: mode === "demo" ? "the Demo unit, read live" : "the unit itself, read live over MIDI" } : { why: got.playing ? "" : got.why, playing: !!got.playing }) });
  }
  stop(): void {
    this.stopper.abort();
  }
  close(): void {
    this.set({ library: null, why: "", playing: false, all: false });
  }
  private async act(busy: string, fn: (l: Library) => Promise<void>): Promise<void> {
    if (!this.library || this.busy) return;
    this.set({ busy, why: "", playing: false });
    try {
      await fn(this.library);
    } catch (e) {
      if (e instanceof UnitPlaying) this.playing = true;
      else this.why = errorText(e);
    }
    this.set({ busy: "" });
  }
  hear(id: string | undefined): Promise<void> {
    const s = this.library?.byId.get(id ?? "");
    return s ? this.act("Reading the sample…", async (l) => play(...(await l.pcm(s)))) : Promise.resolve();
  }
  wav(s: Sample): Promise<void> {
    return this.act("Building the WAV…", async (l) => saveFile(`${s.id}.wav`, sampleWav(...(await l.pcm(s)))));
  }
  wavs(sound: Sound): Promise<void> {
    return this.act("Building the WAVs…", async (l) => {
      const files: { name: string; data: Uint8Array }[] = [];
      for (const id of sound.sampleIds) {
        const s = l.byId.get(id);
        if (s) files.push({ name: `${fileSafe(sound.name)}_${id}.wav`, data: sampleWav(...(await l.pcm(s))) });
      }
      if (files.length === 1 && files[0]) saveFile(files[0].name, files[0].data);
      else if (files.length) saveFile(`${fileSafe(sound.name)}.tar`, tarParts(files) as Uint8Array<ArrayBuffer>[]);
    });
  }
  table(): Promise<void> {
    const { list } = this;
    return this.act(this.from ? "Building the table…" : "Reading the unit…", async () => {
      const flags = list === "samples" ? ["--samples", "--detail", "--usage"] : list === "sounds" ? ["--sounds", "--usage"] : ["--kits"];
      const { unit } = this.m;
      let lines: string[];
      if (this.from) lines = await catalogueLines(new SoundRom((await DumpReader.open(this.m.stores.open(this.from.label))).read), flags);
      else if (unit) lines = await unit.job("the unit's lists of sounds are being read", (d) => whileStopped(d, () => catalogueLines(new SoundRom((off, n) => d.readFlash(off, n)), flags)));
      else throw new Error("The unit isn't connected any more.");
      saveFile(`sr18-${list}.tsv`, `${lines.join("\n")}\n`);
    });
  }
}
