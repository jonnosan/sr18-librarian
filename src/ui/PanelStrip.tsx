/**
 * The strip under the status line on every tab but the Panel: the unit's screen, small (Lcd.tsx), and the transport
 * keys as the panel draws them (REC, PLAY, STOP, PanelFace.tsx), followed live, and "show the whole panel", which
 * opens the full Panel over the tab (`WholePanel`).
 *
 * The reads are the App's (panelLive.ts), shared with the Panel and with the whole panel opened from here: one poller,
 * never two reading the unit at once. The App draws the strip only once a known build has answered (or while a long
 * job it started runs on one); until then nothing but pings goes out.
 *
 * While a long job runs (a backup, a write, a firmware send, a recovery, a restore) the strip says so ("busy: backing
 * up"), its keys are dimmed, and it sends nothing.
 */
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { SCREEN_BYTES } from "../write/panel";
import { KEYS } from "../write/stub";
import { KEY_CLAIM_NAMES } from "../tested";
import { TESTED_KEYS } from "../write/stub";
import { KEYS_ON_PANEL, type PanelKey } from "./panelLayout";
import { KeyButton, useKeyPress, type KeyState } from "./PanelFace";
import { Lcd, lampClass } from "./Lcd";
import type { PanelLive } from "./panelLive";

/** The strip's keys, in the order the panel draws them (left to right on the unit's transport row). */
export const STRIP_KEYS: readonly PanelKey[] = [KEYS.REC, KEYS.PLAY, KEYS.STOP].map(
  (c) => KEYS_ON_PANEL.find((k) => k.code === c) as PanelKey,
);

/** The id of the whole panel the strip opens (its toggle's aria-controls). */
export const WHOLE_PANEL_ID = "whole-panel";

export function PanelStrip(props: {
  live: PanelLive;
  /** The long job running now, in a few words ("backing up"), or null. */
  job: string | null;
  /** The whole panel is open over the tab. */
  open: boolean;
  onToggle: () => void;
}) {
  const { live, job } = props;
  const { read, keys, ctl, reached, error, held, isHidden, fresh } = live;
  const disp = read?.display ?? null;
  const screen = read?.screen ?? " ".repeat(SCREEN_BYTES);
  const why = job
    ? `busy: ${job}`
    : error
      ? "the unit didn't answer the screen read"
      : !reached
        ? "waiting for the first screen read"
        : undefined;
  const handlers = useKeyPress({
    onKeyDown: (code, o) => {
      if (!why) ctl?.keyDown(code, o);
    },
    onKeyUp: (code) => ctl?.keyUp(code),
  });
  const keyState = (k: { code: number }): KeyState => ({
    untested: KEY_CLAIM_NAMES.has(k.code) && !TESTED_KEYS.has(k.code),
    disabled: why,
    held: keys.held.has(k.code),
    latched: keys.latched.has(k.code),
  });

  // Escape lets go of a key held from here (the whole panel, when open, does it itself).
  useEffect(() => {
    if (!ctl || props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ctl.active()) ctl.releaseAll("Escape: the page let go of every held key and dropped the dial's steps.");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ctl, props.open]);

  const state = job
    ? `busy: ${job}`
    : held
      ? "paused: another step or tab holds the unit"
      : error
        ? "the unit didn't answer the screen read"
        : !live.live
          ? "Live is off"
          : isHidden && !live.holding
            ? "paused while this tab is hidden"
            : null;
  const run = read ? (read.running ? "playing" : "stopped") : "not read yet";
  return (
    <div class={`strip${job ? " strip-busy" : ""}`} role="group" aria-label="The unit's screen and transport, live">
      <div class="strip-screen">
        <Lcd small display={disp} screen={screen} stale={!fresh} />
      </div>
      <div class="strip-keys" role="group" aria-label="Transport">
        <span class="strip-led" title={`REC light: ${disp ? (disp.leds.REC === "blink" ? "flashing" : disp.leds.REC === "on" ? "on" : "off") : "not read"}, as the unit said`}>
          <span class={`lamp${lampClass(disp?.leds.REC)}`} aria-hidden="true" />
        </span>
        {STRIP_KEYS.map((k) => (
          <KeyButton key={k.code} k={k} state={keyState(k)} handlers={handlers} />
        ))}
      </div>
      <span class="strip-state small" role="status">
        <span class="strip-run">{run}</span>
        {state && <span class={job ? "busy" : "muted"}> · {state}</span>}
        {!job && (error || !live.live) && (
          <>
            {" "}
            <button type="button" class="link" onClick={() => live.setLive(true)}>
              Read it again
            </button>
          </>
        )}
      </span>
      <button type="button" class="strip-toggle" aria-expanded={props.open} aria-controls={WHOLE_PANEL_ID} onClick={props.onToggle}>
        {props.open ? "▴ hide the whole panel" : "▾ show the whole panel"}
      </button>
    </div>
  );
}

/**
 * The whole panel over the tab: the full drawing (the Panel tab's view, given the same live reads), with its own
 * button to hide it. Focus goes to that button when it opens and back to the strip's toggle when it closes; Escape
 * hides it when no key is held (with a key held, Escape lets go of the keys first).
 */
export function WholePanel(props: { onClose: () => void; holding: () => boolean; children: ComponentChildren }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    return () => {
      const t = document.querySelector<HTMLButtonElement>(".strip-toggle");
      t?.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !props.holding()) props.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.onClose, props.holding]);
  return (
    <div class="strip-over" id={WHOLE_PANEL_ID} role="region" aria-label="The whole panel">
      <div class="strip-over-in">
        <div class="strip-over-bar">
          <button type="button" ref={close} onClick={props.onClose}>
            ▴ hide the whole panel
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}
