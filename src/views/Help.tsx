/** The Help tab. Written for a player who has never seen the page: no addresses, no op codes. It needs no unit and no MIDI. */
import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { PowerOn } from "jtx-panel-kit/app/Trouble";
import { ClaimTable } from "jtx-panel-kit/app/Untested";
import { BugReport } from "jtx-panel-kit/view/Links";
import type { Report } from "jtx-panel-kit/core/report";
import type { Claims } from "jtx-panel-kit/core/claims";
import { CLAIMS, KEY_CLAIMS } from "../claims";
import { LATCHABLE, keyName } from "../panel/layout";
import { DEMO_SOUND_HELP } from "../sim/padsound";
import { LINKS, LinkTo, Out, Tag, type View } from "./bits";
import { TROUBLES } from "./Firmware";

/** Everything of other people's that the page rests on. "in the page": it ships with it. */
export const CREDITS: readonly { name: string; to: string; licence: string; what: string }[] = [
  { name: "jtx-remote", to: LINKS.jtxRemote, licence: "MIT", what: "a program for the terminal: the SR-18 code of this page is made after it, and sends the same bytes" },
  { name: "jtx-panel-kit", to: "https://github.com/jonnosan/jtx-panel-kit", licence: "MIT", what: "the frame, the drawing of the panel, MIDI and the steps of an install (in the page)" },
  { name: "Preact", to: "https://preactjs.com", licence: "MIT", what: "draws the page (in the page)" },
  { name: "Vite", to: "https://vite.dev", licence: "MIT", what: "builds the page" },
  { name: "TypeScript", to: "https://www.typescriptlang.org", licence: "Apache-2.0", what: "the language it is written in" },
  { name: "Vitest", to: "https://vitest.dev", licence: "MIT", what: "runs its tests" },
  { name: "happy-dom", to: "https://github.com/capricorn86/happy-dom", licence: "MIT", what: "a browser for its tests" },
  { name: "Playwright", to: "https://playwright.dev", licence: "Apache-2.0", what: "drives Chrome for its tests" },
];
const SECTIONS = [["start", "Start"], ["controls", "Controls"], ["v207", "What V2.07 adds"], ["firmware", "Firmware"], ["limits", "Limits"], ["tried", "Tried on a unit"], ["nothing", "Nothing happens?"], ["more", "More"], ["credits", "Credits"], ["privacy", "Privacy"]] as const;
/** On a phone a table of three columns is a scroll of its own. */
const Table = ({ claims }: { claims: Claims }) => <div class="scroll"><ClaimTable claims={claims} /></div>;
const part = (unit: boolean) => Object.fromEntries(Object.entries(CLAIMS as Claims).filter(([, c]) => c.unit === unit));

/** The likely causes of no answer, most likely first: here and beside the ports. */
export function Causes({ go }: Pick<View, "go">) {
  return (
    <ul>
      <li><b>Still its original firmware?</b> Then it never answers this page. Hold SYSTEM SETUP while you switch the unit on: VERSION V1.02 (or V1.01) is the original one, V2.07 is ours. <a href="#firmware" onClick={(e) => (e.preventDefault(), go("firmware"))}>Put V2.07 on it</a> first.</li>
      <li><b>A cable, or the wrong way round:</b> the SR-18's MIDI OUT goes to your interface's IN, and the interface's OUT to the SR-18's MIDI IN. Both are needed.</li>
      <li><b>The wrong port:</b> choose the ones that your cables are on, for both directions. Some interfaces have several ports, or other names for their two sides.</li>
      <li><b>Another program has the port,</b> on Windows above all: close music programs, MIDI monitors and other tabs of this page.</li>
      <li><b>The unit stands in Download Ready,</b> or stopped with an error: switch it off and on, with no keys held.</li>
    </ul>
  );
}

export function Help({ t, go, page, report }: View & { page: string; report: () => Report }) {
  const { m } = t, alone = m.link.powerOn, to = (tab: string, text: ComponentChildren, at?: string) => <LinkTo onClick={() => go(tab, at)}>{text}</LinkTo>;
  // an address like #help-credits leads to that part, also when the page is opened at it
  useEffect(() => { if (/^#help-/.test(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView?.(); }, []);
  const held = [...LATCHABLE].map(keyName).join(", "), untried = part(false), tried = part(true);
  return (
    <div class="help">
      <h1>Help</h1>
      <p id="help-toc">{SECTIONS.map(([id, name], i) => <span key={id}>{i > 0 && " · "}<a href={`#help-${id}`}>{name}</a></span>)}</p>

      <h2 id="help-start">Start</h2>
      <ul>
        <li id="help-demo"><b>No SR-18 at hand?</b> Start the demo unit. Everything on the page can be tried on it, and nothing goes to any MIDI port. {DEMO_SOUND_HELP} Its pads play the factory sounds from a ROM backup in this browser, if there is one.</li>
        <li><b>With your SR-18:</b> you need a MIDI interface for your computer, with an IN and an OUT. Connect the SR-18's MIDI OUT to the interface's IN, and the interface's OUT to the SR-18's MIDI IN. Turn the volume down. Press "Connect", allow MIDI, and choose both ports if the page asks. Next time it uses the same two.</li>
        <li><b>Browser:</b> Chrome or Edge on a computer. Firefox needs a site permission for MIDI <Tag of="midi.permission" />. Safari, iPhone and iPad have no MIDI: there only the demo unit works.</li>
        <li><b>First things to do:</b><ol>
          <li>Connect the unit. The top of the page says whether it runs V2.07. The original firmware answers nothing.</li>
          <li>On the original firmware: {to("firmware", "put V2.07 on it")}. You need Alesis' own 1.02 update file.</li>
          <li>{to("backup", "Back up")} before you change anything: your patterns, songs and Drum Sets, and the factory sounds.</li>
        </ol></li>
      </ul>

      <h2 id="help-controls">Controls</h2>
      <ul>
        <li><b>A key or a pad</b> goes down when you press it and comes up when you let go, as on the unit. With the keyboard: Tab to it, then Enter or Space.</li>
        <li><b>Holding keys:</b> Shift-click {held}, or turn Latch on and then click or tap it. It stays down until you press it again. Hold MUTE and press DRUM, PERC or BASS to mute that layer. Hold TAP TEMPO and turn the dial to change the tempo. "Let go of everything" and the Escape key let go of all of them.</li>
        <li><b>The VALUE / TEMPO dial:</b> drag round it. Or click it, and then use the mouse wheel or the arrow keys. Each step is one press of INC or DEC. Steps wait for their turn, and the number on the dial says how many are still to go.</li>
        <li><b>A dimmed control</b> does nothing just now. The text beside it says why: most often another job of the page has the unit, or the unit hasn't answered yet.</li>
        <li><b>On the other tabs</b> a small panel shows the unit's screen in words, with REC, PLAY and STOP beside it.</li>
      </ul>

      <h2 id="help-v207">The SR-18 with V2.07: what it adds</h2>
      <p>V2.07 is Alesis' own last firmware, 1.02, with one thing added: a small part that answers this page over MIDI. Everything that you play on the SR-18 works as before. With it, and only with it, this page can:</p>
      <ul>
        <li>show the unit's screen, its indicators and lights, and work its keys and dial;</li>
        <li>back up the 32 MB of factory sounds, and listen to them;</li>
        <li>put your own samples on a user Drum Set's pads, and put the factory sounds back;</li>
        <li>write your patterns, songs and Drum Sets back from a backup.</li>
      </ul>

      <h2 id="help-firmware">Firmware</h2>
      <ul>
        <li><b>Which one is on my unit?</b> Switch it off, hold SYSTEM SETUP and switch it on. The screen shows VERSION (V1.02 is the original, V2.07 is ours), and then SOUNDROM.</li>
        <li><b>Putting V2.07 on, and going back:</b> step by step on the {to("firmware", "Firmware")} tab. <Tag of="firmware.install-browser" /> Before it goes back, the page looks whether the factory sounds are as they came, since the original firmware can't put them back. <Tag of="firmware.revert" /></li>
        <li><b>Recovery:</b> if the unit stops when it starts, after a write that stopped half-way, {to("firmware", "Recovery", "recovery")} writes the broken part of the sounds anew from your ROM backup. <Tag of="recovery.browser" /></li>
        <li><b>This page:</b> {page}.</li>
      </ul>

      <h2 id="help-limits">Limits</h2>
      <ul>
        <li>Pads play at one fixed level from the page. RECORD SETUP is never sent: it froze our unit.</li>
        <li>After a key the page knows only whether the unit plays, and what its screen shows.</li>
        <li>The backup of the factory sounds takes about 8 hours on a real unit. New samples are heard after the unit was switched off and on.</li>
        <li>Writing a Drum Set replaces all your patterns, songs and Drum Sets. The page asks, and offers to save them first.</li>
        <li>One tab works with the unit at a time.</li>
        <li>The page can't tell the original firmware from a missing cable, unless the SR-18's MIDI THRU is on: then the cable test says it. It can't see other MIDI devices on the same cable.</li>
        <li>The page is made for V2.07. Another firmware that answers it is told apart, and is sent nothing.</li>
        <li>The Akai XR20 is the same board, and the page knows one when it answers. Nothing was tried on one. <Tag of="xr20" /></li>
      </ul>

      <h2 id="help-tried">What was tried on a real SR-18</h2>
      <p>The demo unit doesn't count. This is version 2 of the page. It sends the unit the same messages as version 1, in the same order and no closer together. Tests hold it to that, but <b>version 2 itself hasn't been on a real unit yet</b>. What asks or waits in a new way counts as not tried. On the page it is marked <span class="untested">untested</span>.</p>
      <h3>Not tried yet</h3>
      <Table claims={untried} />
      <details class="more" id="help-tried-list"><summary>What was tried, and how: {Object.keys(tried).length} things</summary><Table claims={tried} /></details>
      <details class="more" id="help-tried-keys"><summary>Each key and pad: {Object.values(KEY_CLAIMS).filter((c) => c.unit).length} of {Object.keys(KEY_CLAIMS).length}</summary><Table claims={KEY_CLAIMS} /></details>

      <h2 id="help-nothing">Nothing happens?</h2>
      {alone ? <PowerOn why={alone} /> : <>
        <p>The likely causes, most likely first:</p>
        <Causes go={go} />
        <ul><li><b>"The unit is playing":</b> its sounds can't be read or written while it plays. Press STOP.</li></ul>
        <h3 id="help-nothing-firmware">While it takes a firmware</h3>
        <div class="scroll"><table><thead><tr><th>What you see</th><th>Try</th></tr></thead><tbody>{TROUBLES.map(([see, attempt]) => <tr key={see}><td>{see}</td><td>{attempt}</td></tr>)}</tbody></table></div>
      </>}
      <p>The {to("log", "MIDI log")} shows every message that was sent (→) and what came back (←). No ← lines at all mean that nothing reaches the page from the unit.</p>
      <p>Still stuck, or something is wrong? <BugReport about={report} /> on GitHub (it needs a free account there). The form opens with this page's version, the firmware and your browser filled in. Please add the MIDI log.</p>

      <h2 id="help-more">More</h2>
      <ul>
        <li>The SR-18's manuals: Alesis' <Out to={LINKS.alesis}>SR18 page</Out>, and its <Out to={LINKS.alesisOld}>old page, archived</Out>, which has them under Downloads.</li>
        <li>The <Out to={LINKS.install}>install guide</Out>, to read or print.</li>
        <li>Alesis' own <Out to={LINKS.update}>1.02 update</Out> and a dump of the <Out to={LINKS.soundRom}>factory sound ROM</Out> (SOUNDROM V1.06d), at the Internet Archive.</li>
        <li>The <Out to={`https://github.com/${LINKS.repo}/tree/main/firmware`}>source code of V2.07</Out>, with a script that makes the same file. The <Out to={`https://github.com/${LINKS.repo}`}>source of this page</Out>.</li>
        <li><Out to={LINKS.notes}>How the SR-18 works inside</Out>: the firmware, the memory, the sounds, the update format.</li>
        <li><Out to={LINKS.jtxRemote}>jtx-remote</Out>: the same from a terminal.</li>
      </ul>

      <h2 id="help-credits">Credits</h2>
      <p>Made by <Out to="https://github.com/jonnosan">Jonno Downes</Out>. <Out to={LINKS.licence}>MIT licence</Out>.</p>
      <ul>{CREDITS.map((c) => <li key={c.name}><Out to={c.to}>{c.name}</Out> ({c.licence} licence): {c.what}</li>)}</ul>
      <p>The licences of what is in the page: <a href="./THIRD-PARTY.txt">THIRD-PARTY.txt</a>.</p>
      <p>An independent project, not made, supported or endorsed by Alesis or Akai. Alesis, SR-18, SR18, Akai and XR20 are names of their owners, used here only to say which unit the page is for.</p>

      <h2 id="help-privacy">Privacy</h2>
      <ul>
        <li><b>The page sends nothing anywhere.</b> Once it is loaded it can't: its own security policy forbids it. No cookies, and nobody counts visits. "Report a bug" opens a form on GitHub, where you see what you send before you send it.</li>
        <li><b>Files that you choose</b> (the firmware update, your WAVs, a backup) are read in this tab and never uploaded. The firmware file isn't kept.</li>
        <li><b>What it keeps in this browser, for each unit name:</b> the ROM backup (32 MB), the patterns, songs and Drum Sets that you saved, each Drum Set that you wrote, with your samples in it, and how far a write got.</li>
        <li><b>And small notes:</b> the names of the two MIDI ports that you used last; under a port's name, how many MIDI channel changes the page made; under a unit's name, when its sounds were changed; and, if an install or a recovery broke off, that it did, and whether the last install was looked at and found whole.</li>
        <li><b>For this tab only,</b> until you close it: which install step you had reached and what you had ticked, and the MIDI log.</li>
        <li><b>To remove it:</b> in {to("backup", "Backup & restore")} you can delete the ROM backup alone, one saved copy of your patterns, or everything kept for a unit name. The small notes go when you clear this site's data in the browser. That deletes everything here, the backups too: save them as files first.</li>
      </ul>
    </div>
  );
}
