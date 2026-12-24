/**
 * The SR-18's screen as the page draws it from one read (src/write/display.ts): the dot-matrix text (fields 0 and
 * 1), the two 7-segment numbers (the pattern or song number; the tempo or the page), and the fixed indicators (the
 * mode names, DRUMS / PERC / BASS, OCTAVE, QUANTIZE and its note value, SWING and its amount, PRESET / USER, A / B /
 * FILL). An indicator that is off is drawn faint, as on the glass; one that flashes flashes (the page's own blink
 * clock, about 0.37 s on and off, from the firmware's code; not measured).
 *
 * Where the indicators sit follows the "display layout" drawing in the SR-18 reference manual; which bit lights which
 * word is read from the firmware, the words themselves inferred. Drawing only: no MIDI here.
 */
import type { ComponentChildren } from "preact";
import { shownTempo, type DisplayState, type Lamp } from "../write/display";

const MODES: [string, string][] = [
  ["PATTERN", "PATTERN"],
  ["SONG", "SONG"],
  ["PTN_PLAY", "PTN PLAY"],
  ["STEP_EDIT", "STEP EDIT"],
  ["DRUM_SET", "DRUM SET"],
  ["RECORD", "RECORD"],
  ["SYSTEM", "SYSTEM"],
  ["SETUP", "SETUP"],
];

type Seg = "on" | "blink" | "off";

function seg(d: DisplayState | null, name: string): Seg {
  return (d?.indicators[name] as Seg | undefined) ?? "off";
}

function S(props: { s: Seg; children: ComponentChildren; title?: string; class?: string }) {
  return (
    <span class={`seg ${props.s}${props.class ? ` ${props.class}` : ""}`} title={props.title}>
      {props.children}
    </span>
  );
}

const SWINGS = ["54%", "58%", "62%", "OFF"];


/** How many flags the quantize note has, by its value (the glass draws a note with up to three flags, and a 3 for triplets). */
const FLAGS: Record<string, number> = { "1/4": 0, "1/8": 1, "1/16": 2, "1/32": 3 };

/** The quantize note: head and stem lit for any value, one flag per halving below a quarter note. */
function Note(props: { q: string | null }) {
  const base = props.q && props.q !== "OFF" ? props.q.replace("T", "") : null;
  const flags = base ? (FLAGS[base] ?? 0) : -1;
  const o = (on: boolean) => (on ? "on" : "off");
  return (
    <svg class="lcd-note" viewBox="0 0 16 26" aria-hidden="true">
      <g class={`seg ${o(flags >= 0)}`}>
        <ellipse cx="6" cy="21.5" rx="5" ry="3.6" transform="rotate(-20 6 21.5)" />
        <rect x="9.6" y="2" width="1.6" height="19" />
      </g>
      {[0, 1, 2].map((i) => (
        <path key={i} class={`seg ${o(flags > i)}`} d={`M11.2 ${2 + i * 4.2} l4.4 3.2 v1.6 l-4.4 -3.2 z`} />
      ))}
    </svg>
  );
}

/**
 * The screen, laid out as the manual's display drawing: on the left the dot-matrix text over the mode words, then
 * QUANTIZE, SWING / DRUMS PERC and PATTERN PLAY / BASS OCTAVE along the bottom; on the right SONG PATTERN / PRESET USER
 * over the 2-digit number, DRUMSET EDITED, then PAGE TEMPO over the 3-digit number. Field 1 is drawn on a second
 * dot-matrix line under field 0 (seen on a unit's glass, 23 Dec 2026).
 * `screen` (24 characters) is shown when there is no decoded read yet.
 */
export function Lcd(props: { display: DisplayState | null; screen: string; stale: boolean; small?: boolean }) {
  const d = props.display;
  const f0 = d ? d.field0 : props.screen.slice(0, 8);
  const f1 = d ? d.field1 : props.screen.slice(9, 15);
  if (props.small) return <SmallLcd d={d} f0={f0} f1={f1} stale={props.stale} />;
  const edited: Seg = seg(d, "DRUMSET_EDITED_3") !== "off" || seg(d, "DRUMSET_EDITED_27") !== "off" ? "on" : "off";
  const field3Label = seg(d, "TEMPO") !== "off" ? "TEMPO" : seg(d, "PAGE") !== "off" ? "PAGE" : "";
  const q = d?.quantize ?? null;
  return (
    <div class={`lcd${props.stale ? " stale" : ""}`} aria-label="The unit's screen" aria-live="off">
      <div class="lcd-l">
        <span class="lcd-dm" data-field="0">
          {f0}
        </span>
        <div class="lcd-l2">
          <span class="lcd-dm" data-field="1">
            {f1}
          </span>
          <span class="lcd-stack lcd-ab2" title="The pattern playing in song mode, or the one queued (inferred)">
            <span>
              <S s={seg(d, "A_2")}>A</S>
              <S s={seg(d, "B_2")}>B</S>
            </span>
            <S s={seg(d, "FILL_2")}>FILL</S>
            <S s={seg(d, "USER_2")}>USER</S>
          </span>
        </div>
        <div class="lcd-modes">
          <span class="lcd-mrow">
            <S s={seg(d, "SETUP")}>SETUP</S>
            <S s={seg(d, "SYSTEM")}>SYSTEM</S>
            <S s={seg(d, "EQ_COMP")}>
              COMP/EQ
            </S>
            <S s={seg(d, "REVERB")}>
              REVERB
            </S>
          </span>
          <span class="lcd-mrow lcd-mrow2">
            <S s={seg(d, "RECORD")}>RECORD</S>
            <S s={seg(d, "DRUM_SET")}>DRUM SET</S>
            <S s={seg(d, "STEP_EDIT")}>STEP EDIT</S>
          </span>
        </div>
        <div class="lcd-bot">
          <span class="lcd-q" data-quantize={q ?? ""} title={q ? `quantize ${q}` : undefined}>
            <S s={seg(d, "QUANTIZE")}>QUANTIZE</S>
            <span class="lcd-qv">
              <Note q={q} />
              <span class="lcd-stack">
                <S s={q === "OFF" ? "on" : "off"}>OFF</S>
                <S s={q?.endsWith("T") ? "on" : "off"}>3</S>
              </span>
            </span>
          </span>
          <span class="lcd-sw">
            <span>
              <S s={seg(d, "SWING")}>SWING</S> <S s={d?.swing === "OFF" ? "on" : "off"}>OFF</S>
            </span>
            <span class="lcd-sw-v">
              {SWINGS.filter((v) => v !== "OFF").map((v) => (
                <S key={v} s={d?.swing === v ? "on" : "off"}>
                  {v}
                </S>
              ))}
            </span>
          </span>
          <span class="lcd-pp">
            <S s={seg(d, "PTN_PLAY")}>PATTERN PLAY</S>
          </span>
          <span class="lcd-dp">
            <S s={seg(d, "DRUMS")}>DRUMS</S>
            <S s={seg(d, "PERC")}>PERC</S>
          </span>
          <span class="lcd-bass">
            <S s={seg(d, "BASS")}>BASS</S>
            <span>
              <S s={d?.octave === "-1" ? "on" : "off"}>-1</S> <S s={seg(d, "OCTAVE")}>OCTAVE</S>{" "}
              <S s={d?.octave === "+1" ? "on" : "off"}>+1</S>
            </span>
          </span>
        </div>
      </div>
      <div class="lcd-r">
        <span class="lcd-sp">
          <S s={seg(d, "SONG")}>SONG</S>
          <S s={seg(d, "PATTERN")}>PATTERN</S>
          <S s={seg(d, "PRESET")}>PRESET</S>
          <S s={seg(d, "USER")}>USER</S>
        </span>
        <span class="lcd-n2">
          <span class="lcd-7seg n2" data-field="2">
            {d ? d.field2 : "  "}
          </span>
          <span class="lcd-stack">
            <span>
              <S s={seg(d, "A")}>A</S>
              <S s={seg(d, "B")}>B</S>
            </span>
            <S s={seg(d, "FILL")}>FILL</S>
          </span>
        </span>
        <span class="lcd-ed">
          <S s={edited} title="DRUMSET EDITED: which of its two segments says which is not known">
            DRUMSET EDITED
          </S>
        </span>
        <span class="lcd-pt">
          <S s={seg(d, "PAGE")}>PAGE</S>
          <S s={seg(d, "TEMPO")}>TEMPO</S>
        </span>
        <span class="lcd-7seg n3" data-field="3" title={field3Label ? `shows the ${field3Label === "TEMPO" ? "tempo" : "page number"}` : undefined}>
          {d ? d.field3 : "   "}
        </span>
      </div>
    </div>
  );
}

/**
 * The same screen, small (the strip on every tab): its two dot-matrix lines and its two numbers, drawn as on the full
 * screen, with the word over the 3-digit number (TEMPO or PAGE) when it is lit. The fixed indicators are left to the
 * full drawing.
 */
function SmallLcd(props: { d: DisplayState | null; f0: string; f1: string; stale: boolean }) {
  const { d } = props;
  const field3Label = seg(d, "TEMPO") !== "off" ? "TEMPO" : seg(d, "PAGE") !== "off" ? "PAGE" : "";
  return (
    <div class={`lcd strip-lcd${props.stale ? " stale" : ""}`} aria-label="The unit's screen" aria-live="off">
      <span class="strip-lcd-dm">
        <span class="lcd-dm" data-field="0">
          {props.f0}
        </span>
        <span class="lcd-dm" data-field="1">
          {props.f1}
        </span>
      </span>
      <span class="lcd-7seg n2" data-field="2">
        {d ? d.field2 : "  "}
      </span>
      <span class="strip-lcd-n3">
        <S s={field3Label ? "on" : "off"} class="strip-lcd-l">
          {field3Label || "TEMPO"}
        </S>
        <span class="lcd-7seg n3" data-field="3">
          {d ? d.field3 : "   "}
        </span>
      </span>
    </div>
  );
}

const LAYER_WORDS: [string, string][] = [
  ["DRUMS", "drums"],
  ["PERC", "percussion"],
  ["BASS", "bass"],
];

/** The screen and the lights in words, for beside the drawing: "Pattern 00 · tempo 120 · DRUMS flashing (muted) ...". */
export function screenWords(d: DisplayState | null, running: boolean | null): string {
  if (!d) return "";
  const out: string[] = [];
  const mode = MODES.filter(([k]) => d.indicators[k]).map(([, l]) => l);
  if (mode.length) out.push(mode.join(" + "));
  if (d.field2.trim()) out.push(`${d.indicators.SONG ? "song" : "pattern"} ${d.field2.trim()}`);
  const t = shownTempo(d);
  if (t !== null) out.push(`tempo ${t}`);
  else if (d.indicators.PAGE && d.field3.trim()) out.push(`page ${d.field3.trim()}`);
  for (const [k, w] of LAYER_WORDS) {
    if (d.indicators[k] === "blink") out.push(`${k} flashing (${w} muted)`);
    else if (d.indicators[k]) out.push(`${k} lit (${w} selected)`);
  }
  if (d.quantize) out.push(`quantize ${d.quantize}`);
  if (d.swing) out.push(`swing ${d.swing}`);
  if (d.octave) out.push(`octave ${d.octave}`);
  // REC is the only light read from the unit that an SR-18 has (TEMPO is drawn from the tempo); the other light
  // states the firmware keeps light nothing on the unit
  const lights = d.leds.REC && d.leds.REC !== "off" ? [`REC ${d.leds.REC === "blink" ? "flashing" : "lit"}`] : [];
  if (running !== null) lights.unshift(running ? "playing" : "stopped");
  if (lights.length) out.push(lights.join(", "));
  return out.join(" · ");
}

/** A light's class for the drawing. */
export function lampClass(l: Lamp | undefined): string {
  return l === "on" ? " lit" : l === "blink" ? " flash" : "";
}
