/**
 * The SR-18's top panel, drawn as the unit lays it out (src/ui/panelLayout.ts): the screen with the two lights to
 * its left and the VALUE / TEMPO dial to its right, the number and pad-bank keys, the transport row, the mode and
 * setup keys, PAGE and TAP TEMPO, and the twelve pads with their printed names.
 *
 * Wide (the panel's box 640 px or more): one drawing at the unit's proportions. Narrow: the four blocks are stacked,
 * each keeping its own layout (the screen block puts the screen first, the lights and the dial under it). Nothing
 * scrolls sideways.
 *
 * `PadGrid` is the pads block on its own, with whatever each pad should show (the Banks step puts files on it).
 *
 * Drawing only: no MIDI here. State comes in (the screen, each key's state, the dial's waiting steps) and only three
 * things go out: a key went down (with Shift or not), a key came up, the dial turned by n steps. What is sent is
 * decided in panelKeys.ts; where everything sits and what it is called, in panelLayout.ts.
 */
import type { ComponentChildren } from "preact";
import type { Lamp } from "../write/display";
import { lampClass } from "./Lcd";
import { Untested } from "./Untested";
import { useRef, useState } from "preact/hooks";
import {
  DIAL,
  DIAL_STEP_DEG,
  DIAL_STEP_PX,
  FRAME,
  GROUPS,
  HAT_WORDS,
  KEYS_ON_PANEL,
  LCD_BOX,
  LEDS,
  PADS,
  PAD_BOTTOM_Y,
  PAD_H,
  PAD_TOP_Y,
  PAD_W,
  PAD_X,
  PRINTED_BOXES,
  aspectOf,
  boxOf,
  within,
  type Box,
  type PanelGroup,
  type PanelKey,
  type PanelPad,
} from "./panelLayout";

export interface KeyState {
  /** Not sent and why (the tooltip). */
  disabled?: string | true;
  untested?: boolean;
  /** Its key-down went out and its key-up hasn't (drawn pressed). */
  held?: boolean;
  /** Held by a latch (drawn lit, aria-pressed). */
  latched?: boolean;
}

/** The REC and TEMPO lights beside the screen. TEMPO pulses once a beat (`beatMs`), playing or stopped. */
export interface Lights {
  rec?: Lamp;
  /** The TEMPO light: pulsing at this beat length, or off (null). */
  tempoBeatMs?: number | null;
  /** Why a light isn't drawn from the unit, for its tooltip (null: it is). */
  note?: string | null;
}

/** The dial as the page shows it: steps waiting to be sent, and whether it can be turned. */
export interface DialState {
  /** + INC steps, - DEC steps, waiting. */
  pending: number;
  /** Why it can't be turned now, if it can't. */
  disabled?: string;
  untested?: boolean;
}

/** What the drawing says happened. Nothing else comes out of it: no MIDI is sent from here. */
export interface PanelEvents {
  /** A key went down; `latch` when Shift was held. */
  onKeyDown(code: number, opts: { latch: boolean }): void;
  onKeyUp(code: number): void;
  /** The dial turned `n` steps: + clockwise, - anticlockwise. */
  onTurn(n: number): void;
}

function group(id: string): PanelGroup {
  return GROUPS.find((g) => g.id === id) as PanelGroup;
}

function Group(props: { g: PanelGroup; children: ComponentChildren; class?: string }) {
  const { g } = props;
  const pos = within(FRAME, g.box);
  return (
    <div
      class={`pgroup pgroup-${g.id}${props.class ? ` ${props.class}` : ""}`}
      role="group"
      aria-label={g.name}
      style={{
        "--l": pos.left,
        "--t": pos.top,
        "--w": pos.width,
        "--h": pos.height,
        "--ar": aspectOf(g.box).toFixed(4),
        "--ar-narrow": aspectOf(g.box, g.stretch).toFixed(4),
      }}
    >
      {props.children}
    </div>
  );
}

function at(g: PanelGroup, b: Box) {
  return within(g.box, b);
}

/** The cymbal picture printed after "HiHat" on pads 4-6: two lines across a stand, closed to wide apart. */
export function HatSymbol({ hat }: { hat: "closed" | "near" | "wide" }) {
  const gap = hat === "closed" ? 2.8 : hat === "near" ? 4.6 : 7.2;
  return (
    <svg class="hat" viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">
      <line x1="8" y1="0" x2="8" y2="12" />
      <line x1="1" y1={6 - gap / 2} x2="15" y2={6 - gap / 2} />
      <line x1="1" y1={6 + gap / 2} x2="15" y2={6 + gap / 2} />
    </svg>
  );
}

/** A pad's printed face: name (and hi-hat picture) top left, note letter top right, number bottom right. */
export function PadFace({ p, name, children }: { p: PanelPad; name?: string; children?: ComponentChildren }) {
  return (
    <>
      <span class="pad-top">
        <span class="pad-name">
          {name ?? p.name.replace(" ", "\u00a0")}
          {p.hat && !name && (
            <>
              {" "}
              <HatSymbol hat={p.hat} />
            </>
          )}
        </span>
        <span class="pad-note" aria-hidden="true">
          {p.note}
        </span>
      </span>
      {children}
      <span class="pad-num" aria-hidden="true">
        {p.pad}
      </span>
    </>
  );
}

/** The pads' accessible name: "Pad 4, HiHat (closed)". */
export function padLabel(p: PanelPad, name?: string): string {
  return `Pad ${p.pad}, ${name ?? (p.hat ? `${p.name} (${HAT_WORDS[p.hat]})` : p.name)}`;
}

/** The twelve pads, 7-12 over 1-6, inside the printed box. `render` draws each pad (a button, a drop zone...). */
export function PadGrid(props: { render: (p: PanelPad, style: Record<string, string>) => ComponentChildren; class?: string }) {
  const g = group("pads");
  return (
    <Group g={g} class={props.class}>
      <div class="pbox" style={at(g, [8, 69.6, 92, 95])} aria-hidden="true" />
      {PADS.map((p) => {
        const col = (p.pad - 1) % 6;
        const cy = p.pad > 6 ? PAD_TOP_Y : PAD_BOTTOM_Y;
        return props.render(p, at(g, boxOf(PAD_X[col] as number, cy, PAD_W, PAD_H)));
      })}
    </Group>
  );
}

function KeyLabel({ k }: { k: PanelKey }) {
  const lines = k.label.split("\n");
  const tri = k.arrow === "up" ? "△" : k.arrow === "down" ? "▽" : null;
  // INC is printed under its triangle, DEC over it; PAGE has the triangle before the word.
  const words = lines.map((l, i) => (
    <span class="kl" key={i}>
      {l}
    </span>
  ));
  return (
    <span class="klabel" aria-hidden="true">
      {tri && k.code !== 8 && <span class={`tri${k.name.startsWith("PAGE") ? " inline" : ""}`}>{tri}</span>}
      {words}
      {k.sub && <span class="ksub">{k.sub}</span>}
      {tri && k.code === 8 && <span class="tri">{tri}</span>}
    </span>
  );
}

/** One step of the dial in words: "3 steps up waiting". */
export function pendingText(n: number): string {
  if (!n) return "";
  const k = Math.abs(n);
  return `${k} step${k === 1 ? "" : "s"} ${n > 0 ? "up (INC)" : "down (DEC)"} waiting`;
}

/**
 * The VALUE / TEMPO dial: turned by dragging round it, by the mouse wheel or trackpad over it, or by the arrow keys
 * when it has the focus. Each step is reported (`onTurn`); the steps still waiting are shown on it.
 */
export function Dial(props: { dial: DialState; onTurn: (n: number) => void }) {
  const { dial } = props;
  const [rot, setRot] = useState(0);
  const drag = useRef<{ id: number; cx: number; cy: number; last: number; acc: number } | null>(null);
  const wheel = useRef(0);
  const off = !!dial.disabled;
  const turn = (n: number) => {
    if (!n || off) return;
    setRot((r) => r + n * DIAL_STEP_DEG);
    props.onTurn(n);
  };
  const angle = (x: number, y: number, cx: number, cy: number) => (Math.atan2(y - cy, x - cx) * 180) / Math.PI;
  const label = `VALUE / TEMPO dial: drag round it, use the mouse wheel over it, or the arrow keys. Each step is one press of INC or DEC${dial.untested ? " (untested on a unit)" : ""}${dial.disabled ? `. Not now: ${dial.disabled}` : ""}`;
  const waiting = pendingText(dial.pending);
  return (
    <span
      class={`knob${off ? " off" : ""}${dial.pending ? " busy" : ""}`}
      role="spinbutton"
      tabIndex={off ? -1 : 0}
      aria-label={label}
      aria-valuetext={waiting || "nothing waiting"}
      aria-disabled={off || undefined}
      title={label}
      onKeyDown={(e) => {
        const n = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : e.key === "ArrowDown" || e.key === "ArrowLeft" ? -1 : 0;
        if (!n) return;
        e.preventDefault();
        turn(n);
      }}
      onWheel={(e) => {
        if (off) return;
        e.preventDefault();
        const px = e.deltaMode === 1 ? e.deltaY * 20 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
        // a mouse wheel's notch (100 px or more at once) is one step; a trackpad's small deltas add up
        if (Math.abs(px) >= 100) {
          wheel.current = 0;
          return turn(px < 0 ? 1 : -1);
        }
        wheel.current -= px;
        const n = Math.trunc(wheel.current / DIAL_STEP_PX);
        wheel.current -= n * DIAL_STEP_PX;
        turn(n);
      }}
      onPointerDown={(e) => {
        if (off || e.button !== 0) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        drag.current = { id: e.pointerId, cx, cy, last: angle(e.clientX, e.clientY, cx, cy), acc: 0 };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const a = angle(e.clientX, e.clientY, d.cx, d.cy);
        let diff = a - d.last;
        if (diff > 180) diff -= 360;
        if (diff < -180) diff += 360;
        d.last = a;
        d.acc += diff; // clockwise on screen is a positive angle (y grows downwards)
        const n = Math.trunc(d.acc / DIAL_STEP_DEG);
        d.acc -= n * DIAL_STEP_DEG;
        turn(n);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <span class="dimple" style={{ transform: `rotate(${rot}deg)` }} />
      {waiting && (
        <span class="dial-pending" aria-hidden="true">
          {dial.pending > 0 ? `+${dial.pending}` : `−${-dial.pending}`}
        </span>
      )}
    </span>
  );
}

/** A key's look from its state: dashed (untested), lit (latched), pressed (held). */
function stateClass(s: KeyState): string {
  return `${s.untested ? " untested" : ""}${s.latched ? " latched" : s.held ? " down" : ""}`;
}

/** What a key's pointer and click events send: down and up, or a whole press from the keyboard. */
export type KeyHandlers = (code: number, off: boolean) => Record<string, (e: any) => void>;

/**
 * The press handlers for the panel's keys: a pointer's down and up are the key's down and up (the click that follows
 * is not a second press); Enter, Space or a click with no pointer events is a whole press.
 */
export function useKeyPress(ev: Pick<PanelEvents, "onKeyDown" | "onKeyUp">): KeyHandlers {
  /** Keys pressed by a pointer: their click (which follows the pointer's up) is not a second press. */
  const byPointer = useRef(new Set<number>());
  return (code: number, off: boolean) => ({
    onPointerDown: (e: PointerEvent) => {
      if (off || e.button !== 0) return;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      byPointer.current.add(code);
      ev.onKeyDown(code, { latch: e.shiftKey });
    },
    onPointerUp: () => {
      if (!byPointer.current.has(code)) return;
      ev.onKeyUp(code);
      setTimeout(() => byPointer.current.delete(code), 0); // the click that follows is this press's own
    },
    onPointerCancel: () => {
      if (byPointer.current.delete(code)) ev.onKeyUp(code);
    },
    onClick: (e: MouseEvent) => {
      if (off) return;
      if (byPointer.current.has(code)) return; // the pointer's down and up were sent already
      // the keyboard (Enter, Space) or a click with no pointer events: a whole press
      ev.onKeyDown(code, { latch: e.shiftKey });
      ev.onKeyUp(code);
    },
  });
}

/** One panel key as the panel draws it (its printed label, its state), placed by `style` when given. */
export function KeyButton(props: { k: PanelKey; state: KeyState; style?: Record<string, string>; handlers: KeyHandlers }) {
  const { k, state: s } = props;
  const refused = k.refused;
  const disabled = !!refused || !!s.disabled;
  const why = refused ?? (typeof s.disabled === "string" ? s.disabled : undefined);
  const title = refused
    ? refused
    : [k.name + (k.sub ? ` ${k.sub}` : ""), s.untested ? "untested on a unit" : "tried on a unit", s.latched ? "held: press again to let go" : "", k.hint, why]
        .filter(Boolean)
        .join(" · ");
  return (
    <button
      type="button"
      class={`key${stateClass(s)}${refused ? " refused" : ""}${k.code === 42 ? " big" : ""}`}
      data-code={k.code}
      style={props.style}
      disabled={disabled}
      title={title}
      aria-label={refused ? `${k.name} (${refused})` : k.name}
      aria-pressed={s.latched ? "true" : undefined}
      {...props.handlers(k.code, disabled)}
    >
      <KeyLabel k={k} />
    </button>
  );
}

export function PanelFace(props: {
  /** The screen's content (the page's 24 characters). */
  screen: ComponentChildren;
  /** Each key's state: disabled (with the reason), untested, held, latched. */
  keyState: (k: { code: number }) => KeyState;
  dial: DialState;
  /** The REC and TEMPO lights (absent: drawn off, not read). */
  lights?: Lights;
} & PanelEvents) {
  const top = group("top");
  const left = group("left");
  const right = group("right");
  const handlers = useKeyPress(props);
  const button = (k: PanelKey, g: PanelGroup) => (
    <KeyButton key={k.code} k={k} state={props.keyState(k)} style={at(g, boxOf(k.cx, k.cy, k.w, k.h))} handlers={handlers} />
  );
  const inGroup = (g: PanelGroup) => KEYS_ON_PANEL.filter((k) => k.cx >= g.box[0] && k.cx <= g.box[2] && k.cy >= g.box[1] && k.cy <= g.box[3]);
  const dialSize = { width: `${((DIAL.d / (top.box[2] - top.box[0])) * 100).toFixed(3)}%` };
  return (
    <div class="sr18" role="group" aria-label="The SR-18's top panel">
      <div class="sr18-frame" style={{ "--ar": aspectOf(FRAME).toFixed(4) }}>
        <Group g={top}>
          <div class="lcdbox" style={at(top, LCD_BOX)}>
            {props.screen}
          </div>
          {LEDS.map((l) => {
            const li = props.lights;
            const tempo = l.id === "tempo";
            const beat = tempo ? li?.tempoBeatMs : null;
            const cls = tempo ? (beat ? " pulse" : "") : lampClass(li?.rec);
            const what = !li
              ? "not read from the unit"
              : tempo
                ? beat
                  ? `pulsing once a beat (${Math.round(60000 / beat)} BPM), playing or stopped, drawn from the tempo on the screen`
                  : "off: drawn from the tempo on the screen, and none is shown"
                : li.rec === "blink"
                  ? "flashing, as the unit said"
                  : li.rec === "on"
                    ? "on, as the unit said"
                    : "off, as the unit said";
            return (
              <span key={l.id} class="led" style={at(top, [l.cx - 3, l.cy - 1.4, l.cx + 3, l.cy + 4])} title={`${l.label} light: ${what}${li?.note ? ` (${li.note})` : ""}`}>
                <span class={`lamp${cls}`} aria-hidden="true" style={beat ? { "--beat": `${beat}ms` } : undefined} />
                <span class="ledl">{l.label}</span>
              </span>
            );
          })}
          <div class="dial" style={{ ...at(top, [DIAL.cx - DIAL.d / 2, 5.6, DIAL.cx + DIAL.d / 2, 37.5]), ...dialSize }}>
            <Dial dial={props.dial} onTurn={props.onTurn} />
            <span class="diall">
              VALUE / TEMPO{props.dial.untested && " "}{props.dial.untested && <Untested claim="dial.inc-dec" />}
            </span>
          </div>
        </Group>
        <Group g={left}>
          {PRINTED_BOXES.map((b, i) => (
            <div key={i} class="pbox" style={at(left, b)} aria-hidden="true" />
          ))}
          {inGroup(left).map((k) => button(k, left))}
        </Group>
        <Group g={right}>{inGroup(right).map((k) => button(k, right))}</Group>
        <PadGrid
          render={(p, style) => {
            const s = props.keyState(p);
            const label = padLabel(p);
            return (
              <button
                key={p.code}
                type="button"
                class={`key padkey${stateClass(s)}`}
                data-code={p.code}
                style={style}
                disabled={!!s.disabled}
                aria-label={label}
                title={[label, s.untested ? "untested on a unit" : "tried on a unit", typeof s.disabled === "string" ? s.disabled : ""]
                  .filter(Boolean)
                  .join(" · ")}
                {...handlers(p.code, !!s.disabled)}
              >
                <PadFace p={p} />
              </button>
            );
          }}
        />
      </div>
    </div>
  );
}
