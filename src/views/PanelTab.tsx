/** The Panel tab, beside the drawing: holding keys, what the unit's screen says in words, the layers' MIDI channels, and what was sent. */
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { DEMOS } from "../demo";
import { LATCHABLE, LATCH_HINT, keyName } from "../panel/layout";
import { KEYS } from "../write/stub";
import { LAYER_WORDS, NO_ROM_NOTE, attachDemoSound } from "../sim/padsound";
import { Tag, type View, useModel, whyNot } from "./bits";
import { LayerChannels } from "./LayerChannels";
import { canPress, waiting } from "./Front";
import { screenWords } from "./Lcd";
import type { Model } from "../model";

const time = (d: Date) => d.toTimeString().slice(0, 8);
export const LET_GO = "Escape: the page let go of every held key and dropped the dial's steps.";

/** Under the drawing: the screen, its indicators and the lights in words. */
export function Words({ m }: { m: Model }) {
  useModel(m, "face");
  const words = screenWords(m.face?.display ?? null, m.face ? m.face.running : null), pending = m.keys?.state().pending ?? 0;
  return (
    <>
      <p id="screen-words" class="caption">{words ? <><b>On the unit:</b> {words}</> : "The screen shows after the first reading."} <Tag of="display.indicators" /></p>
      {pending !== 0 && <p class="caption busy" role="status">Dial: {waiting(pending)}, sent one at a time as the unit answers.</p>}
    </>
  );
}
/** One short line for the strip on the other tabs. */
export function brief(m: Model): ComponentChildren {
  const f = m.face;
  if (!f) return "Reading the unit…";
  const d = f.display, name = d.field0.trim(), no = d.field2.trim();
  return <>{name || "SR-18"}{no && ` · ${d.indicators.SONG ? "song" : "pattern"} ${no}`}{d.indicators.TEMPO && ` · tempo ${d.field3.trim()}`} · {f.running ? "playing" : "stopped"}</>;
}

function Holding({ m }: { m: Model }) {
  const { keys } = m, st = keys?.state();
  if (!keys || !st) return null;
  const held = [...st.latched].map(keyName), any = st.down.size > 0 || st.latched.size > 0 || st.pending !== 0 || !!keys.stuck;
  return (
    <section>
      <div class="row">
        <label class="check"><input id="latch" type="checkbox" checked={st.latchMode} onChange={(e) => keys.setLatchMode(e.currentTarget.checked)} /> <span>Latch</span></label>
        <button id="release" class={any ? "main" : ""} disabled={!any} onClick={() => void keys.letGoOfEverything().catch(() => undefined)}>Let go of everything</button>
        <label class="check"><input id="live" type="checkbox" checked={m.live} onChange={(e) => m.setLive(e.currentTarget.checked)} /> <span>Follow the screen</span></label>
      </div>
      <p id="held" class="mute">{held.length ? <><b>Held: {held.join(", ")}.</b> Press it again, "Let go of everything" or Escape lets go.{st.latched.has(KEYS.TAP as number) && " While TAP TEMPO is held, the dial changes the tempo."}</>
        : <>Shift-click holds {[...LATCHABLE].map(keyName).join(", ")} down until the next click. On a phone, turn Latch on and tap. {LATCH_HINT}</>}</p>
      {st.note && <p id="key-note" class={st.note.bad ? "bad" : "mute"} role="status">{st.note.text}</p>}
    </section>
  );
}
function DemoPads({ t }: { t: View["t"] }) {
  const { m, demoSound } = t, sim = m.demoNow?.sim ?? null, { state, last } = demoSound;
  useEffect(() => {
    if (!sim) return;
    const offs = [demoSound.watch(() => t.m.tell("face")), attachDemoSound(sim, demoSound)];
    void demoSound.refresh(); // a backup made or imported since counts
    return () => offs.forEach((f) => f());
  }, [sim, demoSound]);
  if (!sim) return null;
  return (
    <p id="demo-sound" class="mute" role="status"><b>Sound:</b>{" "}
      {state.kind === "looking" ? "looking for a ROM backup in this browser…"
        : state.kind === "rom" ? <>the pads play the factory sounds of Drum Set {state.drumSet}{state.bass ? ` and bass ${state.bass}` : ""}, from the ROM backup “{state.label}” in this browser. BASS plays one sound at one pitch on every pad.</>
        : <>{NO_ROM_NOTE}. Until then a pad makes a short click.{state.why && ` (${state.why})`}</>}
      {last && <> Last: pad {last.pad} on {LAYER_WORDS[last.layer] ?? "?"}, {last.sound ?? "a click"}.</>}
    </p>
  );
}
/** What somebody standing at the demo unit could do. */
function AtTheDemo({ t }: { t: View["t"] }) {
  const { m } = t, u = m.demoNow;
  if (!u) return null;
  return (
    <div class="card demo" id="at-the-unit">
      <div class="row" role="group" aria-label="The demo unit"><b>Demo unit</b>
        <button class="small" id="demo-play" disabled={m.stock || !!m.link.holds} onClick={() => u.sim.setRunning(!u.sim.running())}>Press {u.sim.running() ? "STOP" : "PLAY"} on the unit itself</button>
        <button class="small" id="demo-power" disabled={!!m.link.holds} onClick={() => m.powerCycleDemo()}>Switch it off and on</button>
        <select id="demo-kind" aria-label="Another demo unit" value={u.kind.id} disabled={!!m.link.holds} onChange={(e) => m.startDemo(e.currentTarget.value)}>{DEMOS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
      </div>
      <DemoPads t={t} />
      <p class="mute">It is a simple model of an SR-18, not its firmware: its screen follows PLAY, STOP, PATTERN PLAY, the layer keys and the mutes. Other keys are sent, but change nothing on its screen.</p>
    </div>
  );
}
export function PanelTab({ t }: View) {
  const { m } = t, { keys } = m;
  useModel(m, "face");
  // leaving the tab lets go of every key that is held from here
  useEffect(() => () => m.keys?.releaseAll(null), []);
  const why = whyNot(m), recent = keys?.recent ?? [];
  return (
    <>
      <h1>Panel</h1>
      <p>The unit's own screen, keys and dial, from here. {why ? <><b>Keys wait:</b> {why}.</> : !canPress(m) ? "Keys wait for the first reading of the screen." : !m.live ? "The screen isn't followed just now." : "Read about three times a second while this browser tab is in sight."}</p>
      <Holding m={m} />
      <LayerChannels t={t} />
      <AtTheDemo t={t} />
      <h2>Last keys</h2>
      <p id="recent">{recent.length === 0 ? <span class="mute">None yet.</span> : recent.map((l, i) => <span key={`${l.at.getTime()}-${i}`}>{i > 0 && " · "}<b>{l.label}</b> {time(l.at)}{l.note && <span class={l.bad ? "bad" : "mute"}> {l.note}</span>}</span>)}</p>
      <p class="unknown">Keys do on the unit exactly what its own panel does, erasing and saving too. A key is down as long as you hold it, and a pad plays at one fixed level. Each step of the dial is one press of INC or DEC.</p>
      <details class="more">
        <summary>More about this panel</summary>
        <ul>
          <li>RECORD SETUP is drawn, but never sent: it froze our unit twice.</li>
          <li>INC, DEC and the PAGE keys repeat when they are held, so the page always sends them as one short press.</li>
          <li>The page presses a key as a finger does: it clears the key's place in the unit's own key memory, and puts it back when you let go. Nothing is loaded into the unit for it.</li>
          <li>Held keys are let go of by "Let go of everything", by Escape, by STOP (before STOP is sent), when a long job begins, when you leave this tab or close the page. If the MIDI port goes there is nothing to send to: the unit keeps the key held until the page has it again, or until it is switched off.</li>
          <li>The screen and its indicators are read where the firmware keeps them. The TEMPO light is drawn from the tempo, since its own pulses are too short to read. REC and TEMPO are the only lights on an SR-18.</li>
          <li>COUNT and START are the footswitch sockets, not keys, so they aren't drawn.</li>
        </ul>
      </details>
    </>
  );
}
