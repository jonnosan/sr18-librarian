/**
 * The SR-18's screen as the page draws it from one read (src/write/display.ts): the dot-matrix text (fields 0 and
 * 1), the two 7-segment numbers (the pattern or song number; the tempo or the page), and the fixed indicators (the
 * mode names, DRUMS / PERC / BASS, OCTAVE, QUANTIZE and its note value, SWING and its amount, PRESET / USER, A / B /
 * FILL). An indicator that is off is drawn faint, as on the glass; one that flashes flashes (the page's own blink
 * clock, about 0.37 s on and off, from the firmware's code; not measured).
 *
 * Where the indicators sit on the glass is the page's own arrangement, not the unit's: which bit is which word is
 * read from the firmware, the words themselves inferred. Drawing only: no MIDI here.
 */
import type { ComponentChildren } from "preact";
import { shownTempo, type DisplayState, type Lamp } from "../write/display";

/** Indicators whose glass text is not known: drawn with a question mark. */
export const GUESSED = new Set(["EQ_COMP", "REVERB"]);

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

/** The screen. `screen` (24 characters) is shown when there is no decoded read yet. */
export function Lcd(props: { display: DisplayState | null; screen: string; stale: boolean }) {
  const d = props.display;
  const f0 = d ? d.field0 : props.screen.slice(0, 8);
  const f1 = d ? d.field1 : props.screen.slice(9, 15);
  const edited: Seg = seg(d, "DRUMSET_EDITED_3") !== "off" || seg(d, "DRUMSET_EDITED_27") !== "off" ? "on" : "off";
  const field3Label = seg(d, "TEMPO") !== "off" ? "TEMPO" : seg(d, "PAGE") !== "off" ? "PAGE" : "";
  return (
    <div class={`lcd${props.stale ? " stale" : ""}`} aria-label="The unit's screen" aria-live="off">
      <div class="lcd-row lcd-modes">
        {MODES.map(([k, label]) => (
          <S key={k} s={seg(d, k)}>
            {label}
          </S>
        ))}
        <S s={edited} title="DRUMSET EDITED: which of its two segments says which is not known">
          EDITED
        </S>
      </div>
      <div class="lcd-row lcd-main">
        <span class="lcd-dm" data-field="0">
          {f0}
        </span>
        <span class="lcd-dm lcd-dm1" data-field="1">
          {f1}
        </span>
        <span class="lcd-num">
          <span class="lcd-7seg n2" data-field="2">
            {d ? d.field2 : "  "}
          </span>
          <span class="lcd-pu">
            <S s={seg(d, "PRESET")}>PRESET</S>
            <S s={seg(d, "USER")}>USER</S>
          </span>
          <span class="lcd-pu">
            <S s={seg(d, "A")}>A</S>
            <S s={seg(d, "B")}>B</S>
            <S s={seg(d, "FILL")}>FILL</S>
          </span>
        </span>
      </div>
      <div class="lcd-row lcd-status">
        <span class="lcd-grp">
          <S s={seg(d, "DRUMS")}>DRUMS</S>
          <S s={seg(d, "PERC")}>PERC</S>
          <S s={seg(d, "BASS")}>BASS</S>
        </span>
        <span class="lcd-grp">
          <S s={seg(d, "OCTAVE")}>OCTAVE</S>
          <S s={d?.octave === "-1" ? "on" : "off"}>−1</S>
          <S s={d?.octave === "+1" ? "on" : "off"}>+1</S>
        </span>
        <span class="lcd-grp">
          <S s={seg(d, "QUANTIZE")}>QUANTIZE</S>
          <S s={d?.quantize ? "on" : "off"} class="lcd-val">
            {d?.quantize ?? "1/16"}
          </S>
        </span>
        <span class="lcd-grp">
          <S s={seg(d, "SWING")}>SWING</S>
          {SWINGS.map((v) => (
            <S key={v} s={d?.swing === v ? "on" : "off"}>
              {v}
            </S>
          ))}
        </span>
        <span class="lcd-grp lcd-n3">
          <span class="lcd-n3-labels">
            <S s={seg(d, "TEMPO")}>TEMPO</S>
            <S s={seg(d, "PAGE")}>PAGE</S>
          </span>
          <span class="lcd-7seg n3" data-field="3" title={field3Label ? `shows the ${field3Label === "TEMPO" ? "tempo" : "page number"}` : undefined}>
            {d ? d.field3 : "   "}
          </span>
        </span>
      </div>
      <div class="lcd-row lcd-extra">
        <span class="lcd-grp" title="The queued or song-step pattern (the page's word; inferred)">
          <span class="lcd-cap">next</span>
          <S s={seg(d, "A_2")}>A</S>
          <S s={seg(d, "B_2")}>B</S>
          <S s={seg(d, "FILL_2")}>FILL</S>
          <S s={seg(d, "USER_2")}>USER</S>
        </span>
        <S s={seg(d, "REVERB")} title="Its text on the glass is not known">
          REVERB?
        </S>
        <S s={seg(d, "EQ_COMP")} title="Its text on the glass is not known">
          EQ/COMP?
        </S>
      </div>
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
  const lights = Object.entries(d.leds)
    .filter(([k, v]) => v !== "off" && k !== "TEMPO")
    .map(([k, v]) => `${k} ${v === "blink" ? "flashing" : "lit"}`);
  if (running !== null) lights.unshift(running ? "playing" : "stopped");
  if (lights.length) out.push(lights.join(", "));
  return out.join(" · ");
}

/** A light's class for the drawing. */
export function lampClass(l: Lamp | undefined): string {
  return l === "on" ? " lit" : l === "blink" ? " flash" : "";
}
