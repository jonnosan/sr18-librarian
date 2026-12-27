/**
 * The cable test, for a unit that doesn't answer: one harmless SysEx, only when its owner presses the button, and how many
 * times it comes back.
 *
 * The message uses manufacturer ID 0x7D (non-commercial), so no device acts on it. With the SR-18's MIDI THRU on
 * (or an interface routing in to out), what we send comes straight back: once means the cable loop is whole and
 * there is no feedback loop; more than once means a loop somewhere; none means THRU is off or a cable is missing.
 * Untested on a unit (claim `cable.thru-test` in src/tested.ts).
 */
import { same } from "jtx-panel-kit/files/bytes";
import type { Port } from "jtx-panel-kit/core/port";
import { sleep } from "jtx-panel-kit/core/timer";

export interface CableResult {
  sent: Uint8Array;
  echoes: number;
  /** Other messages that arrived meanwhile (clock, notes are counted here too if the interface passes them). */
  others: number;
  verdict: "none" | "one" | "loop";
}

export function selfTestMessage(nonce: number): Uint8Array {
  return Uint8Array.from([0xf0, 0x7d, 0x53, 0x52, 0x31, 0x38, (nonce >> 14) & 0x7f, (nonce >> 7) & 0x7f, nonce & 0x7f, 0xf7]);
}

/** `port`: the session's, while the unit is silent and nothing else is asked (`Model.testCable`). */
export async function cableTest(port: Port, o: { waitMs?: number; nonce?: number } = {}): Promise<CableResult> {
  const sent = selfTestMessage(o.nonce ?? Math.floor(Math.random() * 0x1fffff));
  let echoes = 0;
  let others = 0;
  const stop = port.listen((m) => void (same(m, sent) ? echoes++ : others++));
  try {
    port.send(sent);
    await sleep(o.waitMs ?? 600);
  } finally {
    stop();
  }
  return { sent, echoes, others, verdict: echoes === 0 ? "none" : echoes === 1 ? "one" : "loop" };
}
