/**
 * What goes to a unit in Download Ready, as plans for the kit's `sendTimed` (install/send): the update (V2.07, or
 * Alesis' stock 1.02) and one sound-ROM sector from a backup. The loader answers nothing and has a 2,047-byte buffer
 * with no flow control, so the waits are all there is: each message's time on the cable x 1.3 + 15 ms, and 4 s after
 * every block that erases a sector (download.ts). A page's timer may fire a little early, so each wait here is a little
 * longer than the one that was tried on a unit, never shorter.
 *
 * Each message is handed to the browser when it is due, none ahead of time: stopping, or a cable that comes out, takes
 * effect at once, and nothing that waits in the browser can come out later. A slow page only makes gaps longer, which
 * the loader bears.
 *
 * Never a part of an update again: a stopped one is put right by a whole new send, after a power cycle.
 */
import { sha256 } from "jtx-panel-kit/files/bytes";
import type { TimedPlan } from "jtx-panel-kit/install/send";
import { checkSectorDownload, recoveryGaps, splitMessages, updateGaps } from "./download";

/** How many messages an update has (stock 1.02 and V2.07, and the Demo unit's own), and a recovery. */
export const UPDATE_MESSAGES = 1707;
export const RECOVERY_BLOCKS = 683;
/** Added to every wait (ms): a browser's timers may fire up to a millisecond early. */
export const SLACK_MS = 2;
/** After the last message (ms): the loader has programmed it long before. */
export const AFTER_LAST_MS = 1000;

const plan = (gaps: number[], allowed: string, speed: number): TimedPlan => ({
  allowed: [allowed],
  messages: splitMessages,
  waitMs: (n) => Math.max(Math.ceil((gaps[n] ?? 0) * 1000) + SLACK_MS, n === gaps.length - 1 ? AFTER_LAST_MS : 0) / speed,
  firstWritten: 0, // the first block erases
});

/** An update whose SHA-256 must be `sum`. `speed`: the Demo unit only, 1 for a real unit. */
export const updatePlan = (syx: Uint8Array, sum: string, speed = 1): TimedPlan => plan(updateGaps(syx), sum, speed);

/** One sector: checked block by block to be nothing else. Throws in words when it is. */
export async function recoveryPlan(syx: Uint8Array, speed = 1): Promise<TimedPlan> {
  checkSectorDownload(syx);
  return plan(recoveryGaps(syx), await sha256(syx), speed);
}
/** What a plan's stream takes, in seconds. */
export const planSeconds = (p: TimedPlan, syx: Uint8Array): number => p.messages(syx).reduce((a, m, n) => a + p.waitMs(n, m), 0) / 1000;
