/**
 * Catching a user-memory dump the SR-18 sends from its own panel (System Setup page 17, SEND OUT MIDI) while the
 * page listens: the `04` header, the `05` packets, the `06` end. The result is the .syx the unit's own restore
 * takes, kept in this tab's memory and offered for download. Nothing is sent to the unit.
 *
 * Untested on a unit through the browser (claims `capture.send-out`, `capture.header-version` in src/tested.ts). The format is from captures of a V1.02 unit; what a V2.07 unit puts in
 * the 04 header (its version strings) is not yet seen.
 */
import { DATA, END, HEADER, command, endCount, packetOk, payload, unpackK1 } from "../formats/sr18file";

export interface CapturedDump {
  messages: Uint8Array[];
  /** The 04 header's NUL-separated strings (firmware, boot), as printable text. */
  versions: string[];
  packets: number;
  badPackets: number;
  /** The count the 06 message carries, and whether it matches the packets received. */
  endCount: number;
  complete: boolean;
  at: Date;
}

export function dumpSyx(d: CapturedDump): Uint8Array {
  const n = d.messages.reduce((s, m) => s + m.length, 0);
  const out = new Uint8Array(n);
  let at = 0;
  for (const m of d.messages) {
    out.set(m, at);
    at += m.length;
  }
  return out;
}

function headerStrings(msg: Uint8Array): string[] {
  const parts: string[] = [];
  let cur = "";
  for (const b of payload(msg)) {
    if (b === 0) {
      parts.push(cur.trim());
      cur = "";
    } else if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter((s) => s.length);
}

/** Feed it every received message; it calls `onDone` when a 04 … 06 run has arrived, `onProgress` per packet. */
export class DumpCatcher {
  private cur: Uint8Array[] | null = null;
  private packets = 0;
  private bad = 0;

  constructor(
    private readonly onDone: (d: CapturedDump) => void,
    private readonly onProgress: (packets: number) => void = () => {},
  ) {}

  feed(m: Uint8Array): void {
    const c = command(m);
    if (c === HEADER) {
      this.cur = [m];
      this.packets = this.bad = 0;
      this.onProgress(0);
      return;
    }
    if (!this.cur || c === null) return;
    if (c === DATA) {
      this.cur.push(m);
      this.packets++;
      if (!packetOk(unpackK1(payload(m)))) this.bad++;
      this.onProgress(this.packets);
    } else if (c === END) {
      this.cur.push(m);
      const n = endCount(m);
      const msgs = this.cur;
      this.cur = null;
      this.onDone({
        messages: msgs,
        versions: headerStrings(msgs[0] as Uint8Array),
        packets: this.packets,
        badPackets: this.bad,
        endCount: n,
        complete: n === this.packets && this.bad === 0,
        at: new Date(),
      });
    }
  }
}
