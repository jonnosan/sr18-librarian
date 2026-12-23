/**
 * Panel: the unit's screen (its text, its fixed indicators), its lights and its run flag, read about three times a
 * second, and its panel keys and dial, worked from here. Needs V2.07. This view only joins the parts and says what
 * they do:
 *
 * - the drawing: PanelFace.tsx (no MIDI; key down, key up, dial turned by n) and Lcd.tsx (the screen);
 * - where the indicators and lights live: src/write/display.ts (read from the firmware, untested on a unit);
 * - the panel's description: panelLayout.ts (where everything sits, what may be sent, what may be held);
 * - the reads: panelPoll.ts (screen and run flag, under the unit's Web Lock taken only if free; paused while the
 *   tab is hidden, unless a key is held);
 * - the keys: panelKeys.ts (one queue per connection, down and up, the latch, the dial's steps, letting go).
 *
 * Keys are offered once a screen read has answered on this connection: a unit that can't answer (stock firmware)
 * can't take keys. Keys go through the unit's idle key bytes (src/write/keys.ts): no writer is loaded for them.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { TESTED_KEYS } from "../write/stub";
import { SCREEN_BYTES } from "../write/panel";
import { PanelFace, pendingText, type KeyState } from "./PanelFace";
import type { Connection } from "./connection";
import { PanelPoller, type PanelRead } from "./panelPoll";
import { heldWhenPortWent, keysFor, type KeysState } from "./panelKeys";
import { DIAL_KEYS, LATCHABLE, PADS, LATCH_HINT, LATCH_ONLY_NOTE, LATCH_TESTED, LATCH_UNTESTED, keyName } from "./panelLayout";
import { KEYS } from "../write/stub";
import { Lcd, screenWords } from "./Lcd";
import { shownTempo, type Lamp } from "../write/display";

/** The keys with a light of their own, by the light's name (src/write/display.ts LED_NAMES). */
const KEY_LIGHTS = new Map<number, string>([
  [KEYS.FILL as number, "FILL"],
  [KEYS.A as number, "A"],
  [KEYS.B as number, "B"],
  [KEYS.PLAY as number, "PLAY"],
  [KEYS.MUTE as number, "MUTE"],
]);
/** What the page draws from the firmware read alone (not yet read on a unit), for its label. */
export const DISPLAY_UNTESTED =
  "The indicators and lights are read from where the firmware keeps them (found off line in its code); not yet read on a unit through this page. Which word each indicator is on the glass is inferred (REVERB? and EQ/COMP? are guesses), and so is their layout here";

export { POLL_MS, POLL_GAP_MS } from "./panelPoll";
export { FOLLOW_MS, panelFor } from "./panelKeys";

function hhmmss(d: Date): string {
  return d.toTimeString().slice(0, 8);
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

const PAD_CODES = PADS.map((p) => p.code);

const NO_KEYS: KeysState = { held: new Set(), latched: new Set(), pending: 0, sending: null, note: null, log: [], latchMode: false, stuck: null };

export function RemotePanelView(props: {
  conn: Connection | null;
  /** A step of this page is using the unit (a backup, a flash, a write, a restore). */
  busy: boolean;
  /** What the header says of the unit (e.g. "V2.07 monitor (1,77) · Alesis SR-18"). */
  status: string;
}) {
  const { conn, busy } = props;
  const [live, setLive] = useState(true);
  const [read, setRead] = useState<PanelRead | null>(null);
  const [held, setHeld] = useState(false); // the last read found the unit's lock held elsewhere
  /** A real unit that hasn't answered as V2.07 on this connection yet: nothing is read until it has. */
  const [waiting, setWaiting] = useState(false);
  const [isHidden, setHidden] = useState(hidden());
  const [error, setError] = useState<string | null>(null);
  /** A screen read has answered on this connection: keys are offered from then on. */
  const [reached, setReached] = useState(false);
  const [keys, setKeys] = useState<KeysState>(NO_KEYS);
  const ctl = conn ? keysFor(conn) : null;
  /** The tempo the screen last showed (field 3 shows the page number on other pages). */
  const tempoSeen = useRef<number | null>(null);
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;

  useEffect(() => {
    const on = () => setHidden(hidden());
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  // A new unit: start over. The key sender of the one before lets go of what it holds.
  useEffect(() => {
    setRead(null);
    tempoSeen.current = null;
    setError(null);
    setHeld(false);
    setLive(true);
    setReached(false);
    if (!ctl) return setKeys(NO_KEYS);
    setKeys(ctl.state());
    const off = ctl.subscribe(() => {
      setKeys(ctl.state());
      if (ctl.lastRead) {
        setRead(ctl.lastRead);
        ctl.lastRead = null;
      }
    });
    return () => {
      off();
      ctl.dispose();
    };
  }, [ctl]);

  // Escape lets go of everything. (Closing the tab lets go at once wherever the view is: panelKeys.ts.)
  useEffect(() => {
    if (!ctl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && ctl.active()) ctl.releaseAll("Escape: the page let go of every held key and dropped the dial's steps.");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [ctl]);

  // Another step of this page took the unit: held keys go first.
  useEffect(() => {
    ctl?.setBusy(busy);
  }, [ctl, busy]);
  useEffect(() => {
    if (held) ctl?.lockLost("Another step or tab took the unit");
  }, [ctl, held]);

  const holding = keys.held.size > 0 || keys.pending !== 0 || keys.latched.size > 0;
  // A held key keeps the reads going (a hidden tab, Live off) so that a silent unit is noticed within 2 s.
  const polling = !!conn && !busy && !error && ((live && !isHidden) || holding);

  useEffect(() => {
    if (!polling || !conn) return;
    const poller = new PanelPoller(conn, {
      onRead: (r) => {
        setRead(r);
        setError(null);
        setReached(true);
        ctlRef.current?.heard();
      },
      onHeld: (h) => {
        ctlRef.current?.setHeldElsewhere(h); // at once: the tab closing asks it
        setHeld(h);
      },
      onWaiting: setWaiting,
      onError: (msg) => {
        setLive(false);
        setReached(false);
        setError(msg);
      },
      skip: () => !!ctlRef.current?.state().sending,
    });
    poller.start();
    return () => poller.stop();
  }, [polling, conn]);

  if (!conn || !ctl) {
    const orphan = heldWhenPortWent();
    return (
      <section class="card">
        <h2>Panel</h2>
        {orphan && <p class="bad">{orphan}</p>}
        <p class="muted">No unit is connected: choose one at the top (Change unit), or try the Demo unit.</p>
      </section>
    );
  }

  const state = busy
    ? "paused: another step of this page is using the unit"
    : held
      ? "paused: another step or tab holds the unit"
      : !live
        ? holding
          ? "Live is off, read while a key is held"
          : "Live is off"
        : isHidden
          ? holding
            ? "read while a key is held, though this tab is hidden"
            : "paused while this tab is hidden"
          : "read from the unit 3× a second";
  const screen = read?.screen ?? " ".repeat(SCREEN_BYTES);
  const notYet = !reached ? (error ? "the unit can't take keys from this page (see above)" : "waiting for the first screen read") : null;
  const why = busy ? "another step of this page is using the unit" : (notYet ?? undefined);
  const keyState = (k: { code: number }): KeyState => ({
    untested: !TESTED_KEYS.has(k.code),
    disabled: why,
    held: keys.held.has(k.code),
    latched: keys.latched.has(k.code),
    light: lightOf(k.code),
  });
  const heading = reached && !error ? "connected · screen live" : props.status;
  const disp = read?.display ?? null;
  if (disp) {
    const t = shownTempo(disp);
    if (t !== null) tempoSeen.current = t;
  }
  const fresh = (live || holding) && !busy && !held && !error;
  const lightOf = (code: number): Lamp | undefined => {
    const name = KEY_LIGHTS.get(code);
    if (name) return disp ? disp.leds[name] : undefined;
    const pad = PAD_CODES.indexOf(code);
    return pad >= 0 && disp ? disp.pads[pad] : undefined;
  };
  const beat = fresh && read?.running && tempoSeen.current ? 60000 / tempoSeen.current : null;
  const words = screenWords(disp, read ? read.running : null);
  const latchedNames = [...keys.latched].map(keyName);
  return (
    <section class="card remote">
      <div class="row remote-head">
        <h2>Panel</h2>
        <span class="muted">{heading}</span>
        <span class="run">
          <span class={`dot ${read ? (read.running ? "ok" : "none") : "none"}`} aria-hidden="true" />{" "}
          {read ? (read.running ? "playing" : "stopped") : "not read yet"}
        </span>
        <label>
          <input
            type="checkbox"
            checked={live}
            onChange={(e) => {
              const on = (e.target as HTMLInputElement).checked;
              if (on) setError(null);
              setLive(on);
            }}
          />{" "}
          Live
        </label>
      </div>
      <p class="muted small">
        The unit's own screen, keys and dial, from here. Screen: {state}.
        {conn.kind === "demo" && " The Demo unit's screen is a simple model: it follows PLAY, STOP, PTN PLAY, the layer keys and the mutes (hold MUTE, then press DRUM: DRUMS flashes), and REC held arms its REC light. Other keys are sent and listed under Last keys, but change nothing on its screen."}
      </p>
      {error && (
        <div class="note bad">
          <p class="plain-text">
            <b>This unit didn't answer the panel's screen read.</b> The Panel needs the V2.07 firmware: a unit on
            stock 1.02 answers nothing over MIDI. Put V2.07 on it in Firmware (or, if it already runs V2.07, check the
            cables and press Check unit), then turn Live on again.
          </p>
          <details class="more">
            <summary>What the page saw</summary>
            <span class="mono small">{error}</span>
          </details>
        </div>
      )}
      {waiting && !busy && (
        <p class="warn">
          The screen is read once the unit has answered as V2.07 on this connection: press Check unit at the top.
          Until then the page sends it nothing but that check.
        </p>
      )}
      {busy && <p class="warn">The unit is busy with another step of this page: the screen is not read and keys are not sent until it is done.</p>}
      {!busy && held && <p class="warn">Another step or another tab of this page holds the unit: the screen is not read until it lets go.</p>}

      <div class="row hold-bar" role="group" aria-label="Holding keys">
        <label title={LATCH_ONLY_NOTE}>
          <input type="checkbox" checked={keys.latchMode} onChange={(e) => ctl.setLatchMode((e.target as HTMLInputElement).checked)} /> Latch
        </label>
        <button type="button" class={holding || keys.stuck ? "primary" : ""} disabled={!holding && !keys.stuck} onClick={() => ctl.releaseAll(null)}>
          Release all
        </button>
        <span class="muted small">
          {latchedNames.length ? (
            <>
              <b>Held:</b> {latchedNames.join(", ")}. Click it again, Release all or Escape lets go.
              {keys.latched.has(KEYS.TAP as number) && " While TAP is held, the dial changes the tempo."}
            </>
          ) : (
            <>
              Shift-click (or Latch on, then click) holds{" "}
              {[...LATCHABLE].map((c, i) => (
                <span key={c}>
                  {i > 0 && ", "}
                  {keyName(c)}
                  {!LATCH_TESTED.has(c) && (
                    <>
                      {" "}
                      <span class="tag" title={LATCH_UNTESTED}>untested</span>
                    </>
                  )}
                </span>
              ))}{" "}
              down until you click it again. {LATCH_HINT}
            </>
          )}
        </span>
      </div>

      <PanelFace
        screen={<Lcd display={disp} screen={screen} stale={!fresh} />}
        lights={disp ? { rec: disp.leds.REC, tempoBeatMs: beat } : undefined}
        keyState={keyState}
        dial={{ pending: keys.pending, disabled: why, untested: !TESTED_KEYS.has(DIAL_KEYS.inc) || !TESTED_KEYS.has(DIAL_KEYS.dec) }}
        onKeyDown={(code, o) => ctl.keyDown(code, o)}
        onKeyUp={(code) => ctl.keyUp(code)}
        onTurn={(n) => ctl.turn(n)}
      />
      <p class="screen-words" aria-live="off">
        {words ? (
          <>
            <b>On the unit:</b> {words}{" "}
          </>
        ) : (
          <span class="muted">The screen's indicators and the lights show after the first read. </span>
        )}
        <span class="tag" title={DISPLAY_UNTESTED}>
          untested
        </span>
      </p>
      <p class="muted small panel-legend">
        <span>
          <span class="legend-key" aria-hidden="true" /> dashed edge and dot: <span class="tag">untested</span> on a unit
          so far
        </span>
        <span>
          <span class="legend-key latched" aria-hidden="true" /> lit: held down
        </span>
        <span>
          <span class="legend-led" aria-hidden="true" /> a key's light (FILL, A, B, PLAY, MUTE; a bar on a pad)
        </span>
        <span>RECORD SETUP is drawn but never sent.</span>
        {notYet && <span>Keys wait for the first screen read.</span>}
      </p>
      {keys.pending !== 0 && (
        <p class="busy" role="status">
          Dial: {pendingText(keys.pending)}, sent one at a time as the unit answers.
        </p>
      )}
      {keys.sending && <p class="busy">Sending {keys.sending}…</p>}
      {keys.note && <p class={keys.note.bad ? "bad" : "muted"}>{keys.note.text}</p>}

      <p>
        <b>Last keys:</b>{" "}
        {keys.log.length === 0 ? (
          <span class="muted">none yet</span>
        ) : (
          keys.log.map((l, i) => (
            <span key={`${l.at.getTime()}-${i}`} class="logkey">
              {i > 0 && " · "}
              {l.label} ({hhmmss(l.at)}){l.note && <span class={l.bad ? "bad" : "muted"}> {l.note}</span>}
            </span>
          ))
        )}
      </p>
      <p class="note">
        Keys change the unit exactly as its own panel does, including erasing and saving. A key goes down when you
        press it and up when you let go; a pad plays at one fixed level. The dial sends one INC or DEC press a step{" "}
        <span class="tag">untested</span>: drag round it, use the mouse wheel or trackpad over it, or focus it and use
        the arrow keys. Steps wait their turn (shown on the dial) and are dropped on STOP, Release all, or when the unit
        goes.
      </p>
      <details class="more">
        <summary>Details</summary>
        <ul class="small">
          <li>
            The screen is the unit's 24-character screen buffer as it is, other bytes shown as spaces. How the unit lays
            out the characters past the 16th is <span class="tag">untested</span>.
          </li>
          <li>
            RECORD SETUP froze the unit twice, so it is never sent. COUNT and START are the footswitch inputs, not
            panel keys, so they are not drawn.
          </li>
          <li>
            Every key's code comes from the firmware's own key table. PATTERN/SONG, DRUM SET, EFFECTS, ERASE, SAVE/COPY,
            SYSTEM SETUP and REC have been tried on a unit, and PLAY (PAUSE) pauses a playing unit and has started a
            stopped one (a song from its top is untested); the rest, STOP among them, are <span class="tag">untested</span>.
            Which PAGE key is up and which is down is inferred from the manual.
          </li>
          <li>
            A key is pressed the way a finger presses it: the page clears its bit in the unit's idle key bytes (read
            first, put back from that read), and the unit's own key scan sees it held. No writer is loaded for keys.
            Through this path MUTE held, and MUTE held while DRUM was pressed, were tried on a unit; every other key
            is <span class="tag">untested</span> this way. INC, DEC and the PAGE keys repeat when held, so the page
            always sends them as one short press.
          </li>
          <li>
            Held keys are let go by the page on Release all, Escape, STOP (before STOP is sent), when another step or
            tab takes the unit, when you leave this view or close the tab, and when the unit hasn't answered for 2 s.
            If the MIDI port goes there is nothing to send to: the unit thinks the key is still held until it is
            restarted or the page reconnects, and on reconnecting the page puts the bytes back before anything else.
          </li>
          <li>
            The screen's indicators and the lights <span class="tag">untested</span>: each read takes the screen's two
            indicator words with the text as it is on the glass now, the mask of what flashes, and the unit's 25 light
            states, where the firmware keeps them (found off line, in its code). Which segment is which word on the
            glass is inferred from the pages that light it; REVERB? and EQ/COMP? have no known text on the glass. The
            layout of the indicators here is the page's own. Flashing runs on the page's own clock, about the unit's
            rate (from the code, not measured): only DRUMS, PERC and BASS flash, when that layer is muted.
          </li>
          <li>
            The REC light is the unit's own state (lit recording, flashing when armed or asking). The TEMPO light
            pulses too briefly to catch at 3 reads a second, so the page pulses it once a beat at the tempo the screen
            shows while the unit plays (inferred). Whether the pads light up on an SR-18 is not checked: the firmware
            keeps a light state for each pad, and when it lights them is not worked out (the Demo unit lights them all
            while stopped, as a model).
          </li>
        </ul>
      </details>
    </section>
  );
}
