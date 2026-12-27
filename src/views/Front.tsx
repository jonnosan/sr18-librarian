/** The unit's top panel: the kit's drawing from panel/drawing.ts, and over it what the kit doesn't draw: the glass of the screen, the lights that flash,
 *  the cymbals and the numbers on the pads, and the dial's waiting steps. */
import { useEffect, useRef, useState } from "preact/hooks";
import { actOn, heldBy } from "jtx-panel-kit/view/act";
import { Panel } from "jtx-panel-kit/view/Panel";
import type { Model } from "../model";
import { type Drawing, NARROW, WIDE } from "../panel/drawing";
import { KEYS } from "../write/stub";
import { shownTempo } from "../write/display";
import { Lcd } from "./Lcd";
import { useModel } from "./bits";

const PHONE = "(max-width: 720px)";
function usePhone(): boolean {
  const [on, set] = useState(() => globalThis.matchMedia?.(PHONE).matches ?? false);
  useEffect(() => {
    const q = globalThis.matchMedia?.(PHONE), f = () => set(q?.matches ?? false);
    q?.addEventListener("change", f);
    return () => q?.removeEventListener("change", f);
  }, []);
  return on;
}
/** Keys go out: the unit has answered, its panel was read, and nothing long runs. */
export const canPress = (m: Model) => m.linked && !!m.face && !m.link.holds;
/** The panel is being followed: drawn bright. */
export const fresh = (m: Model) => canPress(m) && m.live;
/** One step of the dial in words. */
export const waiting = (n: number) => (n ? `${Math.abs(n)} step${Math.abs(n) === 1 ? "" : "s"} ${n > 0 ? "up (INC)" : "down (DEC)"} waiting` : "");
const NONE = new Uint8Array(0);

const HATS = { closed: 2.8, near: 4.6, wide: 7.2 };
function Hat({ hat, x, y, size }: { hat: keyof typeof HATS; x: number; y: number; size: number }) {
  const gap = HATS[hat], k = size / 16;
  return <path class="hat" d={`M8 0V12M1 ${6 - gap / 2}H15M1 ${6 + gap / 2}H15`} transform={`translate(${x} ${y}) scale(${k})`} />;
}
function Over({ d, m }: { d: Drawing; m: Model }) {
  const seen = useRef<number | null>(null), face = m.face, pending = m.keys?.state().pending ?? 0, small = d === NARROW;
  const shown = face ? shownTempo(face.display) : null;
  if (!face) seen.current = null;
  else if (shown !== null) seen.current = shown;
  // The unit's TEMPO light flashes at the tempo whether it plays or not; on a screen without a tempo, at the last one shown, while it plays
  const tempo = shown ?? (face?.running ? seen.current : null), beat = tempo && fresh(m) ? 60000 / tempo : null, rec = face?.display.leds.REC;
  const [r, t] = d.lights as [Drawing["lights"][number], Drawing["lights"][number]];
  return (
    <svg class="over" viewBox={`0 0 ${d.w} ${d.h}`} aria-hidden="true">
      <circle id="light-rec" class={`light ${rec === "on" ? "lit" : rec === "blink" ? "flash" : ""}`} cx={r.x} cy={r.y} r={r.r} />
      <circle id="light-tempo" class={`light ${beat ? "pulse" : ""}`} cx={t.x} cy={t.y} r={t.r} style={beat ? { "--beat": `${beat}ms` } : {}} />
      {d.pads.map((p) => (
        <g key={p.pad}>
          {p.hat && <Hat hat={p.hat} x={p.x + (small ? 5 : 12)} y={p.y + (small ? 6 : 12)} size={small ? 15 : 30} />}
          <text class="number" x={p.x + p.w - (small ? 5 : 11)} y={p.y + p.h - (small ? 26 : 12)} font-size={small ? 10 : 15} text-anchor="end">{p.pad}</text>
        </g>
      ))}
      {pending !== 0 && <text id="dial-waits" class="waiting" x={d.dial.x} y={d.dial.y + d.dial.r * 0.17} font-size={d.dial.r * 0.5} text-anchor="middle">{pending > 0 ? `+${pending}` : `−${-pending}`}</text>}
    </svg>
  );
}
export function Front({ m }: { m: Model }) {
  useModel(m, "face");
  useModel(m);
  const d = usePhone() ? NARROW : WIDE, { face } = m, g = d.glass, share = (n: number, of: number) => `${(100 * n) / of}%`;
  return (
    <div class={`sr18 ${d === NARROW ? "tall" : ""} ${m.linked || face ? "" : "away"}`} style={{ "--w": d.w, "--h": d.h }}>
      <Panel data={d.data} lights={NONE} value={() => 0} max={1} say={(c) => (c.id === "dial" ? waiting(m.keys?.state().pending ?? 0) : "")} linked={canPress(m)}
        act={actOn(d.data, () => (canPress(m) ? m.keys : null))} held={heldBy(m.keys).held} latchHint="Shift+click holds it down until the next click" />
      <Over d={d} m={m} />
      <div class="glass" style={{ left: share(g.x, d.w), top: share(g.y, d.h), width: share(g.w, d.w), height: share(g.h, d.h) }}><Lcd display={face?.display ?? null} screen={face?.screen ?? " ".repeat(24)} stale={!fresh(m)} /></div>
    </div>
  );
}
/** The panel's picture for the start screen and the strip: nothing on it, nothing to press. */
export const Picture = () => <div class="sr18 still" style={{ "--w": WIDE.w, "--h": WIDE.h }}><Panel data={WIDE.data} lights={NONE} value={() => 0} max={1} say={() => ""} linked={false} act={() => undefined} /></div>;

/** REC, PLAY and STOP on every other tab. */
export function Transport({ m }: { m: Model }) {
  useModel(m, "face");
  const off = !canPress(m), press = (code: number, on: boolean, latch = false) => (on ? m.keys?.down(code, { latch }) : m.keys?.up(code));
  const st = m.keys?.state();
  return (
    <span class="transport" role="group" aria-label="Transport">
      {([["REC", KEYS.REC], ["PLAY", KEYS.PLAY], ["STOP", KEYS.STOP]] as [string, number][]).map(([name, code]) => (
        <button class="small" key={name} id={`strip-${name.toLowerCase()}`} disabled={off} title={m.link.holds ? `Not now: ${m.link.holds}` : undefined} {...(name === "REC" ? { "aria-pressed": !!st?.latched.has(code) } : {})}
          onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); press(code, true, e.shiftKey); }} onPointerUp={() => press(code, false)} onPointerCancel={() => press(code, false)}
          onClick={(e) => { if (e.detail === 0) m.keys?.press(code); /* the keyboard */ }}>{name}</button>
      ))}
    </span>
  );
}
