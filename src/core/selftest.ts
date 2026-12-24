/**
 * The cable self-test, for when ping gets silence: send one harmless SysEx and count how many times it comes back.
 * It is never sent by itself: only when the owner presses Test the cable on the silent-unit card (until our firmware
 * has answered, nothing goes out by itself but a ping).
 *
 * The message uses manufacturer ID 0x7D (non-commercial), so no device acts on it. With the SR-18's MIDI THRU on
 * (or an interface routing in to out), what we send comes straight back: once means the cable loop is whole and
 * there is no feedback loop; more than once means a loop somewhere; none means THRU is off or a cable is missing.
 * Untested on a unit (claim `cable.thru-test` in src/tested.ts).
 */
import type { Port } from "./port";
import { sleep } from "./port";
import { bytesEqual } from "./wire";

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

export async function cableTest(
  port: Port,
  opts: { waitMs?: number; nonce?: number; wait?: (ms: number) => Promise<void> } = {},
): Promise<CableResult> {
  const sent = selfTestMessage(opts.nonce ?? Math.floor(Math.random() * 0x1fffff));
  let echoes = 0;
  let others = 0;
  const stop = port.listen((m) => {
    if (bytesEqual(m, sent)) echoes++;
    else others++;
  });
  try {
    port.drain();
    port.send(sent);
    await (opts.wait ?? sleep)(opts.waitMs ?? 600);
  } finally {
    stop();
    port.drain();
  }
  return { sent, echoes, others, verdict: echoes === 0 ? "none" : echoes === 1 ? "one" : "loop" };
}
