/** Small things that several tabs show. */
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { useLive } from "jtx-panel-kit/app/live";
import { Untested } from "jtx-panel-kit/app/Untested";
import { CLAIMS, type ClaimId, isTested } from "../claims";
import { type Found, isXr20 } from "../core/builds";
import type { Model } from "../model";
import { sectorWords } from "../recovery";
import type { Task } from "../tasks/task";
import type { Tasks } from "../tasks";
import { DEFAULT_STUB, STUBS, type Stub, V1, V2 } from "../write/stub";

export interface View { t: Tasks; go(tab: string, part?: string): void }

/** Drawn again whenever one of these has something new. */
export const useTasks = (...tasks: Pick<Task<unknown>, "on">[]) => useLive((again) => { const offs = tasks.map((t) => t.on(again)); return () => offs.forEach((f) => f()); }, tasks);
export const useModel = (m: Model, topic: "state" | "face" | "files" = "state") => useLive((again) => m.on(topic, again), [m]);

export const Tag = ({ of }: { of: ClaimId }) => <Untested of={CLAIMS[of]} />;
/** Only while nobody has tried it: a sentence that says so. */
export const IfUntested = ({ of, children }: { of: ClaimId; children: ComponentChildren }) => (isTested(of) ? null : <>{children}</>);
export const Out = ({ to, children }: { to: string; children: ComponentChildren }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;
export const LinkTo = ({ children, id, onClick }: { children: ComponentChildren; id?: string; onClick(): void }) => <button class="link" id={id} onClick={onClick}>{children}</button>;
export const Check = ({ id, on, off, set, children }: { id: string; on: boolean; off?: boolean; set(on: boolean): void; children: ComponentChildren }) => (
  <label class="check"><input id={id} type="checkbox" checked={on} disabled={off} onChange={(e) => set(e.currentTarget.checked)} /> <span>{children}</span></label>
);
export const Bar = ({ done, total, what }: { done: number; total: number; what: string }) => <progress max={Math.max(total, 1)} value={Math.min(done, total)} aria-label={what} />;
/** What a view has to say of what it did. */
export const Line = ({ said, id }: { said: { text: string; bad: boolean } | null; id?: string }) => said && <p id={id} class={said.bad ? "bad" : "good"} role={said.bad ? "alert" : "status"}>{said.bad ? "" : "✓ "}{said.text}</p>;
export const DemoBox = ({ children }: { children: ComponentChildren }) => <div class="card demo row" role="group" aria-label="On the demo unit"><b>Demo unit</b>{children}</div>;

/** Something with controls in it, folded away: they are only there while it is open, so the Tab key doesn't lead into what can't be seen. */
export function Fold({ id, name, children }: { id: string; name: string; children: ComponentChildren }) {
  const [open, set] = useState(false);
  return <details class="more" id={id} open={open} onToggle={(e) => set(e.currentTarget.open)}><summary>{name}</summary>{open && children}</details>;
}

export const hex7 = (n: number) => `0x${n.toString(16).toUpperCase().padStart(7, "0")}`;
/** The flash addresses, small: for jtx-remote and the MIDI log. */
export const Addresses = ({ sectors, most = 32 }: { sectors: readonly number[]; most?: number }) => (sectors.length ? <p class="mute"><code>{sectors.slice(0, most).map(hex7).join(" ")}{sectors.length > most ? ` … and ${sectors.length - most} more` : ""}</code></p> : null);
/** "sector 3 of 252 (bank 00) may be part-written." with a capital, or that none was. */
export const PartWritten = ({ part }: { part: readonly number[] }) => (part.length ? <>{part.map(sectorWords).join(", ").replace(/^s/, "S")} may be part-written.</> : <>No sector was left part-written.</>);

/** The unit answers with V2.07 and has nothing else to do; else why a button waits, in words. */
export function whyNot(m: Model): string {
  if (m.mode === "none") return "connect a unit, or start the demo unit";
  if (m.link.holds) return m.link.holds;
  if (m.link.hushed) return m.link.hushed;
  if (m.link.elsewhere) return "another tab of this page is using the unit";
  if (m.strange) return "the unit runs a firmware that this page doesn't know";
  return m.linked ? "" : "the unit doesn't answer";
}
/** Under buttons that wait for the unit. */
export const Waits = ({ m, but = "" }: { m: Model; but?: string }) => { const why = whyNot(m); return why && why !== but ? <p class="mute waits">Waits: {why}.</p> : null; };

/** A read or a write that was refused because the unit plays. */
export function Playing({ t, what, retry }: { t: Tasks; what: string; retry?: () => void }) {
  const { m } = t;
  return (
    <div class="warn playing" role="alert">
      <p><b>{what} The unit is playing.</b> Press STOP on the unit, or here, and then try again.</p>
      <div class="row"><button id="press-stop" disabled={!m.linked || !!m.link.holds} onClick={() => m.keys?.press(20)}>STOP</button>{retry && <button id="play-retry" disabled={!!whyNot(m)} onClick={retry}>Try again</button>}</div>
    </div>
  );
}
/** The small program in the unit's memory that writes its flash. */
export const Writer = ({ stub, set, off }: { stub: Stub; set(s: Stub): void; off: boolean }) => (
  <Fold id="writer" name="Advanced: the flash writer">
    <p>A small program that the page puts in the unit's working memory for a write. Both have been used on a unit. It is gone when the unit is switched off.</p>
    {([[V1, "v1", `the usual one${DEFAULT_STUB === V1 ? "" : " of jtx-remote"}: the page selects each 1 MB bank. A note that is played on the unit in the middle of a write can move it to another bank, so nothing else may send it MIDI.`], [V2, "v2", "selects the bank by itself, with everything else in the unit held still, and refuses any place below the sound ROM."]] as const).map(([s, name, text]) => (
      <label class="opt" key={name}><input type="radio" name="writer" checked={stub === s} disabled={off} onChange={() => set(STUBS[name])} /> <b>{name}</b>{s === V2 && <> <Tag of="stub.v2" /></>}<span>{text}</span></label>
    ))}
  </Fold>
);

export const XR20_SOUNDS = "Its factory sounds are other ones, so they won't match the list this page has (SOUNDROM V1.06d, an SR-18's): the check uses this unit's own ROM backup.";
export const XR20_FIRMWARE = "V2.07 is made from Alesis' SR-18 1.02 update file here too. Whether the XR20's own update file is the same isn't known.";
export const Xr20 = ({ found, children }: { found: Found | null; children?: ComponentChildren }) => (isXr20(found) ? <p class="unknown xr20"><b>Akai XR20:</b> <Tag of="xr20" /> the same board, and very likely the same firmware. The page offers everything it has for an SR-18, but none of it was tried on one. {children}</p> : null);

export const LINKS = {
  repo: "jonnosan/sr18-librarian",
  notes: "https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18",
  install: "https://github.com/jonnosan/sr18-librarian/blob/main/INSTALL.md",
  licence: "https://github.com/jonnosan/sr18-librarian/blob/main/LICENSE",
  jtxRemote: "https://github.com/jonnosan/jtx-remote",
  /** Alesis' own SR-18 1.02 update zip, kept there (223 KB, with ld32-app-1.02.syx in it) */
  update: "https://archive.org/details/alesis-sr18-firmware-1.02",
  soundRom: "https://archive.org/details/alesis-sr18-sound-rom-v1.06d",
  alesis: "https://www.alesisdrums.com/multipads-and-drum-machines/sr18/",
  alesisOld: "http://web.archive.org/web/20240414021725/https://www.alesis.com/products/view/sr18.html",
};
