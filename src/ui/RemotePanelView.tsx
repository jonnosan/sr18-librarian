/**
 * Panel: the unit's screen (its text, its fixed indicators), its lights and its run flag, read about three times a
 * second, and its panel keys and dial, worked from here. Needs V2.07. This view only joins the parts and says what
 * they do:
 *
 * - the drawing: PanelFace.tsx (no MIDI; key down, key up, dial turned by n) and Lcd.tsx (the screen);
 * - where the indicators and lights live: src/write/display.ts (read from the firmware; claim `display.indicators`);
 * - the panel's description: panelLayout.ts (where everything sits, what may be sent, what may be held);
 * - the reads: panelPoll.ts (screen and run flag, under the unit's Web Lock taken only if free; paused while the
 *   tab is hidden, unless a key is held), run by panelLive.ts, which the App holds so that the Panel and the strip on
 *   the other tabs (PanelStrip.tsx) share one poller;
 * - the keys: panelKeys.ts (one queue per connection, down and up, the latch, the dial's steps, letting go).
 *
 * Keys are offered once a screen read has answered on this connection: a unit that can't answer (stock firmware)
 * can't take keys. Keys go through the unit's idle key bytes (src/write/keys.ts): no writer is loaded for them.
 */
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { TESTED_KEYS } from "../write/stub";
import { SCREEN_BYTES } from "../write/panel";
import { PanelFace, pendingText, type KeyState } from "./PanelFace";
import type { Connection } from "./connection";
import { heldWhenPortWent, keysFor } from "./panelKeys";
import { usePanelLive, type PanelLive } from "./panelLive";
import { LATCHABLE, LATCH_HINT, LATCH_ONLY_NOTE, keyName } from "./panelLayout";
import { IfUntested, Untested, UntestedTag } from "./Untested";
import { KEY_CLAIM_NAMES, isTested } from "../tested";
import { KEYS } from "../write/stub";
import { Lcd, screenWords } from "./Lcd";
import { shownTempo } from "../write/display";
import type { Stores } from "../rom/dumpstore";
import { LayerChannels } from "./LayerChannels";
import { DemoPadSound } from "./DemoPadSound";

export { POLL_MS, POLL_GAP_MS } from "./panelPoll";
export { FOLLOW_MS, panelFor } from "./panelKeys";

function hhmmss(d: Date): string {
  return d.toTimeString().slice(0, 8);
}

/** Whether any key's claim is still untested (the legend and the Details say so only then). */
const anyKeyUntested = [...KEY_CLAIM_NAMES.keys()].some((c) => !TESTED_KEYS.has(c));
/** The keys tried on a unit, by their printed names, PLAY (PAUSE) aside (its own sentence says what it did). */
const testedKeyNames = [...TESTED_KEYS]
  .filter((c) => c !== KEYS.PLAY)
  .sort((x, y) => x - y)
  .map(keyName)
  .join(", ");

/**
 * The slots a later part of the page fills in the Panel. `layerChannels` is drawn under the screen's words, above the
 * legend: the place for `<LayerChannels>` (src/ui/LayerChannels.tsx), the layers' MIDI channels.
 */
export interface RemotePanelSlots {
  /** Drawn under "On the unit: ..." (the layers' MIDI channels go here); `<LayerChannels>` when left out. */
  layerChannels?: ComponentChildren;
  /** The ROM backups the Demo unit's pads play from (DemoPadSound.tsx); the browser's own when left out. */
  stores?: Stores;
}

export function RemotePanelView(props: {
  conn: Connection | null;
  /** A step of this page is using the unit (a backup, a flash, a write, a restore). */
  busy: boolean;
  /** What the header says of the unit (e.g. "V2.07 monitor (1,77) · Alesis SR-18"). */
  status: string;
  /**
   * The App's live reads (panelLive.ts), shared with the strip on the other tabs: one poller for both. Absent, the
   * view reads the unit itself.
   */
  live?: PanelLive;
} & RemotePanelSlots) {
  const { conn, busy } = props;
  const own = usePanelLive(conn, busy, !props.live);
  const pl = props.live ?? own;
  const { live, read, held, waiting, isHidden, error, reached, keys, holding, fresh } = pl;
  const setLive = pl.setLive;
  const ctl = conn ? keysFor(conn) : null;
  /** The tempo the screen last showed (field 3 shows the page number on other pages). */
  const tempoSeen = useRef<number | null>(null);

  // Leaving the Panel (another tab, the whole panel hidden) lets go of every held key, as before the strip.
  useEffect(() => {
    tempoSeen.current = null;
    if (!ctl) return;
    return () => ctl.dispose();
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
    // a refused key (RECORD SETUP) makes no claim: it is never sent, so it is not "untested"
    untested: KEY_CLAIM_NAMES.has(k.code) && !TESTED_KEYS.has(k.code),
    disabled: why,
    held: keys.held.has(k.code),
    latched: keys.latched.has(k.code),
  });
  const heading = reached && !error ? "connected · screen live" : props.status;
  const disp = read?.display ?? null;
  const shown = disp ? shownTempo(disp) : null;
  if (shown !== null) tempoSeen.current = shown;
  // the unit's TEMPO light flashes at the tempo, playing or stopped (looked at on a unit): pulse whenever the screen
  // shows a tempo, and while playing on a page without one, at the last tempo it showed
  const tempo = shown ?? (read?.running ? tempoSeen.current : null);
  const beat = fresh && tempo ? 60000 / tempo : null;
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
            onChange={(e) => setLive((e.target as HTMLInputElement).checked)}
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
                  <IfUntested claim={`latch:${c}`}>
                    {" "}
                    <Untested claim={`latch:${c}`} />
                  </IfUntested>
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
        dial={{ pending: keys.pending, disabled: why, untested: !isTested("dial.inc-dec") }}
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
        <Untested claim="display.indicators" />
        <Untested claim="display.drumset-edited" />
      </p>
      <div class="layer-channels-slot">
        {props.layerChannels ?? <LayerChannels conn={conn} busy={busy} ready={reached && !error} />}
        <DemoPadSound conn={conn} stores={props.stores} />
      </div>
      <p class="muted small panel-legend">
        {anyKeyUntested && (
          <span>
            <span class="legend-key" aria-hidden="true" /> dashed edge and dot: <UntestedTag /> on a unit so far
          </span>
        )}
        <span>
          <span class="legend-key latched" aria-hidden="true" /> lit: held down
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
        press it and up when you let go; a pad plays at one fixed level. The dial sends one INC or DEC press a step
        <IfUntested claim="dial.inc-dec">
          {" "}
          <Untested claim="dial.inc-dec" />
        </IfUntested>
        : drag round it, use the mouse wheel or trackpad over it, or focus it and use
        the arrow keys. Steps wait their turn (shown on the dial) and are dropped on STOP, Release all, or when the unit
        goes.
      </p>
      <details class="more">
        <summary>Details</summary>
        <ul class="small">
          <li>
            The screen is the unit's 24-character screen buffer as it is, other bytes shown as spaces.
            <IfUntested claim="display.chars-past-16">
              {" "}
              How the unit lays out the characters past the 16th is <Untested claim="display.chars-past-16" />.
            </IfUntested>
          </li>
          <li>
            RECORD SETUP froze the unit twice, so it is never sent. COUNT and START are the footswitch inputs, not
            panel keys, so they are not drawn.
          </li>
          <li>
            Every key's code comes from the firmware's own key table. Tried on a unit: {testedKeyNames}.
            {TESTED_KEYS.has(KEYS.PLAY as number) && " PLAY (PAUSE) pauses a playing unit and has started a stopped one."}
            <IfUntested claim="play.song-from-top">
              {" "}
              PLAY starting a song from its top is <Untested claim="play.song-from-top" />.
            </IfUntested>
            {anyKeyUntested && (
              <>
                {" "}
                The rest{TESTED_KEYS.has(KEYS.STOP as number) ? "" : ", STOP among them,"} are <UntestedTag />.
              </>
            )}
            <IfUntested claim="page-keys.mapping"> Which PAGE key is up and which is down is inferred from the manual.</IfUntested>
          </li>
          <li>
            A key is pressed the way a finger presses it: the page clears its bit in the unit's idle key bytes (read
            first, put back from that read), and the unit's own key scan sees it held. No writer is loaded for keys.
            <IfUntested claim="keys.idle-bytes">
              Through this path MUTE held, and MUTE held while DRUM was pressed, were tried on a unit; every other key is{" "}
              <Untested claim="keys.idle-bytes" /> this way.
            </IfUntested> INC, DEC and the PAGE keys repeat when held, so the page
            always sends them as one short press.
          </li>
          <li>
            Held keys are let go by the page on Release all, Escape, STOP (before STOP is sent), when another step or
            tab takes the unit, when you leave this view or close the tab, and when the unit hasn't answered for 2 s.
            If the MIDI port goes there is nothing to send to: the unit thinks the key is still held until it is
            restarted or the page reconnects, and on reconnecting the page puts the bytes back before anything else.
          </li>
          <li>
            The screen's indicators and the lights
            <IfUntested claim="display.indicators">
              {" "}
              <Untested claim="display.indicators" />
            </IfUntested>
            : each read takes the screen's two
            indicator words with the text as it is on the glass now, the mask of what flashes, and the unit's 25 light
            states, where the firmware keeps them (found off line, in its code). Which segment is which word on the
            glass is inferred from the pages that light it; REVERB? and EQ/COMP? have no known text on the glass. The
            layout of the indicators here is the page's own. Flashing runs on the page's own clock, about the unit's
            rate (from the code, not measured): only DRUMS, PERC and BASS flash, when that layer is muted.
          </li>
          <li>
            The REC light is the unit's own state (lit recording, flashing when armed or asking). The TEMPO light
            flashes at the tempo whether the unit plays or not, too briefly to catch at 3 reads a second, so the page
            pulses it once a beat at the tempo the screen shows. These two are the only lights on an SR-18: no pad
            lights up and no key has a light, though the firmware keeps light states for some keys and the pads.
          </li>
        </ul>
      </details>
    </section>
  );
}
