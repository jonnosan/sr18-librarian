/**
 * The Demo unit's pad sounds on the Panel: listens to the Demo unit's pads while the Panel (or the whole panel) is
 * shown, and says where the sound comes from. Nothing for a real unit. The work is demoSound.ts.
 */
import { useEffect, useState } from "preact/hooks";
import type { Stores } from "../rom/dumpstore";
import type { Connection } from "./connection";
import { DemoSound, LAYER_WORDS, NO_ROM_NOTE, attachDemoSound, pageStores } from "./demoSound";

/** One DemoSound per set of stores (the browser's own when none is handed down), kept across views. */
const byStores = new WeakMap<Stores, DemoSound>();
let ownStores: Stores | null | undefined;
let noStores: DemoSound | null = null;

export function demoSoundFor(stores: Stores | null | undefined): DemoSound {
  const st = stores ?? (ownStores === undefined ? (ownStores = pageStores()) : ownStores);
  if (!st) return (noStores ??= new DemoSound(null));
  let d = byStores.get(st);
  if (!d) {
    d = new DemoSound(st);
    byStores.set(st, d);
  }
  return d;
}

/** For tests: forget the DemoSounds made so far. */
export function resetDemoSounds(): void {
  ownStores = undefined;
  noStores = null;
}

export function DemoPadSound(props: { conn: Connection | null; stores?: Stores | null; sound?: DemoSound }) {
  const sim = props.conn?.kind === "demo" ? (props.conn.sim ?? null) : null;
  const sound = props.sound ?? (sim ? demoSoundFor(props.stores) : null);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!sim || !sound) return;
    const unwatch = sound.watch(() => redraw((n) => n + 1));
    const detach = attachDemoSound(sim, sound);
    void sound.refresh(); // a backup made or imported since the last look counts
    return () => {
      unwatch();
      detach();
    };
  }, [sim, sound]);
  if (!sim || !sound) return null;
  const st = sound.state;
  const last = sound.last;
  return (
    <p class="ds-note small" role="status">
      <b>Demo sound:</b>{" "}
      {st.kind === "looking" ? (
        <span class="muted">looking for a ROM backup in this browser…</span>
      ) : st.kind === "rom" ? (
        <>
          the pads play the factory sounds of Drum Set {st.drumSet} (PERC: its pads 13 to 24){st.bass ? ` and bass ${st.bass}` : ""}, from
          the ROM backup “{st.label}” in this browser. BASS plays its sound at one pitch on every pad.
        </>
      ) : (
        <>
          {NO_ROM_NOTE}. Until then a pad makes a short click.
          {st.why && <span class="muted"> ({st.why})</span>}
        </>
      )}{" "}
      <span class="muted">Not the real firmware: a model of the unit (Help says more).</span>
      {last && (
        <span class="ds-last">
          {" "}
          Last: pad {last.pad} on {LAYER_WORDS[last.layer] ?? "?"}, {last.sound ?? "a click"}.
        </span>
      )}
    </p>
  );
}
