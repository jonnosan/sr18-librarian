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
 */
import type { ComponentChildren } from "preact";
import {
  DIAL,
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

export function PanelFace(props: {
  /** The screen's content (the page's 24 characters). */
  screen: ComponentChildren;
  /** Each key's state: disabled (with the reason), untested. */
  keyState: (k: { code: number }) => KeyState;
  onPress: (k: PanelKey | PanelPad, name: string) => void;
  /** Under the dial, in place of the printed label's tooltip. */
  dialNote: string;
}) {
  const top = group("top");
  const left = group("left");
  const right = group("right");
  const button = (k: PanelKey, g: PanelGroup) => {
    const s = props.keyState(k);
    const refused = k.refused;
    const disabled = !!refused || !!s.disabled;
    const why = refused ?? (typeof s.disabled === "string" ? s.disabled : undefined);
    const title = refused
      ? refused
      : [k.name + (k.sub ? ` ${k.sub}` : ""), s.untested ? "untested on a unit" : "tried on a unit", k.hint, why].filter(Boolean).join(" · ");
    return (
      <button
        key={k.code}
        type="button"
        class={`key${s.untested ? " untested" : ""}${refused ? " refused" : ""}${k.code === 42 ? " big" : ""}`}
        data-code={k.code}
        style={at(g, boxOf(k.cx, k.cy, k.w, k.h))}
        disabled={disabled}
        title={title}
        aria-label={refused ? `${k.name} (${refused})` : k.name}
        onClick={() => !refused && props.onPress(k, k.name)}
      >
        <KeyLabel k={k} />
      </button>
    );
  };
  const inGroup = (g: PanelGroup) => KEYS_ON_PANEL.filter((k) => k.cx >= g.box[0] && k.cx <= g.box[2] && k.cy >= g.box[1] && k.cy <= g.box[3]);
  const dialSize = { width: `${((DIAL.d / (top.box[2] - top.box[0])) * 100).toFixed(3)}%` };
  return (
    <div class="sr18" role="group" aria-label="The SR-18's top panel">
      <div class="sr18-frame" style={{ "--ar": aspectOf(FRAME).toFixed(4) }}>
        <Group g={top}>
          <div class="lcdbox" style={at(top, LCD_BOX)}>
            {props.screen}
          </div>
          {LEDS.map((l) => (
              <span
                key={l.id}
                class="led"
                style={at(top, [l.cx - 3, l.cy - 1.4, l.cx + 3, l.cy + 4])}
                title={`${l.label} light (not read from the unit)`}
              >
                <span class="lamp" aria-hidden="true" />
                <span class="ledl">{l.label}</span>
              </span>
            ))}
          <div class="dial" style={{ ...at(top, [DIAL.cx - DIAL.d / 2, 5.6, DIAL.cx + DIAL.d / 2, 37.5]), ...dialSize }}>
            <span class="knob" role="img" aria-label={`VALUE / TEMPO dial: ${props.dialNote}`} title={props.dialNote}>
              <span class="dimple" />
            </span>
            <span class="diall">VALUE / TEMPO</span>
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
                class={`key padkey${s.untested ? " untested" : ""}`}
                data-code={p.code}
                style={style}
                disabled={!!s.disabled}
                aria-label={label}
                title={[label, s.untested ? "untested on a unit" : "tried on a unit", typeof s.disabled === "string" ? s.disabled : ""]
                  .filter(Boolean)
                  .join(" · ")}
                onClick={() => props.onPress(p, `Pad ${p.pad} ${p.name}`)}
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
