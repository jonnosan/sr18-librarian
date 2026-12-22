/**
 * What step 4 and Restore share: the stub choice, the unit check before a write, the long-job guards (the unit's
 * Web Lock held through the whole write, the screen kept awake, a warning before the tab is closed), progress with
 * time left, and the Demo unit's power-cycle with what it plays afterwards.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Connection } from "./connection";
import { KeepAwake, UnitLock, persistStorage, warnOnLeave } from "./guards";
import { duration } from "./BackupView";
import { DEFAULT_STUB, STUBS, V1, V2, type Stub } from "../write/stub";
import { MIN_PER_SECTOR } from "../plan/slots";
import { SoundRom } from "../rom/soundrom";
import { Program, KIT, fileKey, padName } from "../formats/sr18file";
import { readWav } from "../formats/wavread";
import { play } from "./LibraryView";
import type { UnitReady } from "./bankflow";

export function Untested() {
  return <span class="tag" title="Not yet tried on a real unit through the browser">untested</span>;
}

export const hx7 = (n: number): string => "0x" + n.toString(16).toUpperCase().padStart(7, "0");

/** The RAM stub a write uses. The default is jtx-remote's (v1) until the absolute-offset stub has run on a unit. */
export function StubChoice(props: { stub: Stub; setStub: (s: Stub) => void; disabled?: boolean }) {
  return (
    <fieldset class="choice" disabled={props.disabled}>
      <legend>Flash writer (a small program the page puts in the unit's RAM)</legend>
      <label>
        <input type="radio" name="stub" checked={props.stub === V1} onChange={() => props.setStub(STUBS.v1)} />
        <span>
          <b>v1</b>, jtx-remote's default{DEFAULT_STUB === V1 ? " (the page's too)" : ""}: the page selects each 1 MB
          bank. A note played on the unit mid-write can move a write to another bank, so nothing else may send it MIDI.
        </span>
      </label>
      <label>
        <input type="radio" name="stub" checked={props.stub === V2} onChange={() => props.setStub(STUBS.v2)} />
        <span>
          <b>v2</b>, absolute offsets <Untested />: it selects the bank itself with interrupts off and refuses anything
          below the sound ROM. Not yet run on a unit.
        </span>
      </label>
    </fieldset>
  );
}

export function ReadyLine({ ready, checking }: { ready: UnitReady | null; checking: boolean }) {
  if (checking) return <span class="busy">checking the unit…</span>;
  if (!ready) return <span class="muted">not checked yet</span>;
  if (!ready.ok) return <span class="bad">✗ {ready.note}</span>;
  return (
    <span class="ok">
      ✓ V2.07, stopped. <span class="plain-text">{ready.note}</span>
    </span>
  );
}

/** The unit's Web Lock, the screen kept awake and the leave warning, for one write from start to end. */
export function useWriteGuards() {
  const lock = useRef(new UnitLock());
  const awake = useRef(new KeepAwake());
  useEffect(
    () => () => {
      lock.current.release();
      awake.current.stop();
      warnOnLeave(false);
    },
    [],
  );
  return {
    /** false when another tab (or another job on this page) holds the unit. */
    async start(): Promise<boolean> {
      if (!(await lock.current.take())) return false;
      void persistStorage();
      await awake.current.start();
      warnOnLeave(true);
      return true;
    },
    stop() {
      warnOnLeave(false);
      awake.current.stop();
      lock.current.release();
    },
    get held() {
      return lock.current.held;
    },
  };
}

/** Time left for the sectors still to write: measured once one is done, else the CLI's 2-3 min a sector. */
export function sectorEta(left: number, doneSecs: number[], demo: boolean): string {
  if (left <= 0) return "";
  if (doneSecs.length) {
    const avg = doneSecs.reduce((a, b) => a + b, 0) / doneSecs.length;
    return `about ${duration(avg * left)} left`;
  }
  if (demo) return "";
  return `about ${left * MIN_PER_SECTOR[0]}–${left * MIN_PER_SECTOR[1]} min left`;
}

export function Bar({ done, total }: { done: number; total: number }) {
  return <progress max={Math.max(total, 1)} value={Math.min(done, total)} />;
}

/** The pads as the Demo unit plays them, after the write. */
export interface PadCheck {
  pad: number;
  host: string;
  slot: string;
  wav: Uint8Array;
}

/**
 * The Demo unit after a write: power-cycle it, then what it plays. Before the power-cycle its sample cache still holds
 * the factory samples (as a real unit's does); after it, each host sound plays the pad's new sample (PCM, rate and
 * channels compared with the WAV) and the user Drum Set is in its user memory.
 */
export function DemoAfterWrite(props: { conn: Connection; pads?: PadCheck[]; kit?: number; name?: string }) {
  const sim = props.conn.sim;
  const [cycled, setCycled] = useState(0);
  const [rows, setRows] = useState<{ text: string; ok: boolean; pcm?: Uint8Array; rate?: number; ch?: number }[] | null>(null);
  useEffect(() => {
    let live = true;
    if (!sim) return;
    (async () => {
      const out: { text: string; ok: boolean; pcm?: Uint8Array; rate?: number; ch?: number }[] = [];
      const rom = new SoundRom(sim.heard);
      const sounds = new Map((await rom.sounds()).map((s) => [s.name, s.sampleIds]));
      const samples = new Map((await rom.samples()).map((s) => [s.id, s]));
      for (const p of props.pads ?? []) {
        const zones = sounds.get(p.host) ?? [];
        const s = samples.get(p.slot);
        const want = readWav(p.wav);
        let ok = false;
        let pcm: Uint8Array | undefined;
        let fmt = "";
        if (s && zones.length === 1 && zones[0] === p.slot) {
          const [hdr, got] = await rom.samplePcm(s);
          pcm = got;
          fmt = `${hdr.rate} Hz ${hdr.channels === 1 ? "mono" : `${hdr.channels} ch`}, ${hdr.nsamples} frames`;
          ok = hdr.rate === want.rate && hdr.channels === want.channels && got.length === want.pcm.length && got.every((b, i) => b === want.pcm[i]);
          out.push({
            text: `pad ${p.pad}: ${p.host} → ${p.slot}: ${ok ? "the new sample" : "still the factory sample"} (${fmt})`,
            ok,
            pcm,
            rate: hdr.rate ?? undefined,
            ch: hdr.channels ?? undefined,
          });
        } else {
          out.push({ text: `pad ${p.pad}: ${p.host} still plays ${zones.join(", ") || "nothing"} (the factory sample)`, ok: false });
        }
      }
      if (props.kit !== undefined) {
        const f = sim.userFiles().get(fileKey(KIT, props.kit));
        if (f) {
          const kit = Program.read(f);
          const used = kit.pads.filter((x) => x.level > 0).length;
          out.push({ text: `user Drum Set ${String(props.kit).padStart(2, "0")}: ${kit.name}, ${used} pads playing (${kit.pads.filter((x) => x.level > 0).map(padName).join(", ")})`, ok: kit.name === props.name });
        } else out.push({ text: `user Drum Set ${String(props.kit).padStart(2, "0")}: not in the user memory yet`, ok: false });
      }
      if (live) setRows(out);
    })().catch((e) => live && setRows([{ text: `could not read the Demo unit: ${e instanceof Error ? e.message : String(e)}`, ok: false }]));
    return () => {
      live = false;
    };
  }, [cycled, sim]);
  if (!sim) return null;
  return (
    <div class="demo-after">
      <div class="row">
        <button
          onClick={() => {
            sim.powerCycle();
            setCycled((n) => n + 1);
          }}
        >
          Demo: power-cycle the unit
        </button>
        <span class="muted small">{cycled ? `power-cycled ${cycled === 1 ? "once" : `${cycled} times`}` : "not power-cycled since the write"}</span>
      </div>
      {rows && (props.pads?.length || props.kit !== undefined) ? (
        <>
          <p class="small">What the Demo unit plays now:</p>
          <ul class="checks">
            {rows.map((r, i) => (
              <li key={i} class={r.ok ? "ok-line" : "muted"}>
                {r.ok ? "✓ " : "· "}
                {r.text}{" "}
                {r.pcm && r.rate && (
                  <button
                    class="link"
                    onClick={() => play({ index: 0, id: "", flash: 0, length: 0, nsamples: null, rate: r.rate ?? null, channels: r.ch ?? 1, loop: null }, r.pcm as Uint8Array)}
                  >
                    ▶
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
