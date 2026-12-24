/**
 * The unit's screen and run flag, followed live, for the Panel tab and the strip under the status line on every other
 * tab: one hook, held by the App, so there is only ever one poller (panelPoll.ts) for both, never two reading the
 * unit at once. No drawing here.
 *
 * - Reads run while `on` (the Panel tab, or the strip, is shown), Live is on and the tab is visible, or while a key
 *   is held (the 2 s rule: a silent unit is noticed with a key down, hidden tab or not). Never while `busy` (a step
 *   of the page has the unit) or after a read failed (Live goes off: no retry loop on a unit that doesn't answer).
 * - The key sender (panelKeys.ts) is told when the unit answered, when another step or tab holds it, and when the
 *   page is busy; its follow reads (after PLAY or STOP) come back here as the read shown.
 * - `resetKey` changing (a lost unit answering again) starts over, Live on.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Connection } from "./connection";
import { PanelPoller, type PanelRead } from "./panelPoll";
import { keysFor, type KeysState, type PanelKeys } from "./panelKeys";

export const NO_KEYS: KeysState = { held: new Set(), latched: new Set(), pending: 0, sending: null, note: null, log: [], latchMode: false, stuck: null };

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

export interface PanelLive {
  /** The connection's key sender (null: no unit, or not on). */
  ctl: PanelKeys | null;
  /** The last read (null: none yet on this connection). */
  read: PanelRead | null;
  /** The last read found the unit's lock held by another step or tab. */
  held: boolean;
  /** A real unit that hasn't answered as V2.07 on this connection yet: nothing is read until it has. */
  waiting: boolean;
  /** This browser tab is hidden. */
  isHidden: boolean;
  /** Why the reads stopped (a read failed), or null. */
  error: string | null;
  /** A screen read has answered on this connection: keys are offered from then on. */
  reached: boolean;
  /** Live is on (reads run while the tab is visible). */
  live: boolean;
  /** Live on or off; on also clears a failed read, so the reads start again. */
  setLive(on: boolean): void;
  keys: KeysState;
  /** Something held or waiting on the unit (a key down, a latch, dial steps). */
  holding: boolean;
  /** The poller runs now. */
  polling: boolean;
  /** What is shown is being followed (not paused, not failed): drawn bright, not faded. */
  fresh: boolean;
}

export function usePanelLive(conn: Connection | null, busy: boolean, on: boolean, resetKey: unknown = 0): PanelLive {
  const [live, setLiveState] = useState(true);
  const [read, setRead] = useState<PanelRead | null>(null);
  const [held, setHeld] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [isHidden, setHidden] = useState(hidden());
  const [error, setError] = useState<string | null>(null);
  const [reached, setReached] = useState(false);
  const [keys, setKeys] = useState<KeysState>(NO_KEYS);
  const ctl = conn && on ? keysFor(conn) : null;
  const ctlRef = useRef(ctl);
  ctlRef.current = ctl;

  useEffect(() => {
    const onVis = () => setHidden(hidden());
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // A new unit (or a lost one back): start over. The key sender of the one before lets go of what it holds.
  useEffect(() => {
    setRead(null);
    setError(null);
    setHeld(false);
    setWaiting(false);
    setLiveState(true);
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
  }, [ctl, resetKey]);

  // Another step of this page took the unit: held keys go first.
  useEffect(() => {
    ctl?.setBusy(busy);
  }, [ctl, busy]);
  useEffect(() => {
    if (held) ctl?.lockLost("Another step or tab took the unit");
  }, [ctl, held]);

  const holding = keys.held.size > 0 || keys.pending !== 0 || keys.latched.size > 0;
  const polling = !!ctl && !busy && !error && ((live && !isHidden) || holding);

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
        setLiveState(false);
        setReached(false);
        setError(msg);
      },
      skip: () => !!ctlRef.current?.state().sending,
    });
    poller.start();
    return () => poller.stop();
  }, [polling, conn]);

  return {
    ctl,
    read,
    held,
    waiting,
    isHidden,
    error,
    reached,
    live,
    setLive: (v: boolean) => {
      if (v) setError(null);
      setLiveState(v);
    },
    keys,
    holding,
    polling,
    fresh: (live || holding) && !busy && !held && !error,
  };
}
