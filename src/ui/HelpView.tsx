/**
 * Help: how to start, the controls, what V2.07 adds, the firmware, the limits, what to do when nothing happens,
 * where to read more, the credits and privacy. It needs no unit and no MIDI: it opens from the menu at any time.
 * Written for a player, not for us: no addresses or op codes here.
 */
import type { ComponentChildren } from "preact";
import type { Tab } from "./App";
import { CLAIMS, LATCH_CLAIM_NAMES, LATCH_TESTED, isTested } from "../tested";
import { IfUntested, Untested, UntestedTag } from "./Untested";
import { FW_LINKS, FirmwareTrouble } from "./FirmwareGuide";
import { DEMO_SOUND_HELP } from "./demoSound";

export const HELP_LINKS = {
  me: "https://github.com/jonnosan",
  source: "https://github.com/jonnosan/sr18-librarian",
  firmware: "https://github.com/jonnosan/sr18-librarian/tree/main/firmware",
  issues: "https://github.com/jonnosan/sr18-librarian/issues/new",
  licence: "https://github.com/jonnosan/sr18-librarian/blob/main/LICENSE",
  install: FW_LINKS.install,
  firmwareZip: FW_LINKS.firmwareZip,
  soundRom: FW_LINKS.soundRom,
  findings: "https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18",
  jtxRemote: "https://github.com/jonnosan/jtx-remote",
  alesisPage: "https://www.alesisdrums.com/multipads-and-drum-machines/sr18/",
  alesisArchive: "http://web.archive.org/web/20240414021725/https://www.alesis.com/products/view/sr18.html",
  preact: "https://preactjs.com/",
  vite: "https://vite.dev/",
  typescript: "https://www.typescriptlang.org/",
  vitest: "https://vitest.dev/",
  happyDom: "https://github.com/capricorn86/happy-dom",
  typesNode: "https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node",
  /** Preact's licence, as the page ships it (public/THIRD-PARTY-NOTICES.txt). */
  notices: "THIRD-PARTY-NOTICES.txt",
};

/** Every piece of other people's work the page rests on, with its licence and whether it ships in the page. */
export const CREDITS: { name: string; href: string; licence: string; what: string }[] = [
  { name: "jtx-remote", href: HELP_LINKS.jtxRemote, licence: "MIT", what: "the SR-18 code this page is a port of (by Jonno Downes)" },
  { name: "Preact", href: HELP_LINKS.preact, licence: "MIT", what: "draws the page; the one library bundled into it (© 2015-present Jason Miller)" },
  { name: "Vite", href: HELP_LINKS.vite, licence: "MIT", what: "builds the page (not shipped)" },
  { name: "TypeScript", href: HELP_LINKS.typescript, licence: "Apache-2.0", what: "the language it is written in (not shipped)" },
  { name: "Vitest", href: HELP_LINKS.vitest, licence: "MIT", what: "runs its tests (not shipped)" },
  { name: "happy-dom", href: HELP_LINKS.happyDom, licence: "MIT", what: "the browser its tests run in (not shipped)" },
  { name: "@types/node", href: HELP_LINKS.typesNode, licence: "MIT", what: "type descriptions for its build and test scripts (not shipped)" },
];

function Sec(props: { id: string; title: string; children: ComponentChildren }) {
  return (
    <section class="help-sec" id={`help-${props.id}`} aria-labelledby={`help-${props.id}-h`}>
      <h3 id={`help-${props.id}-h`}>{props.title}</h3>
      {props.children}
    </section>
  );
}

function A(props: { href: string; children: ComponentChildren }) {
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer">
      {props.children}
    </a>
  );
}

/** Help's "Tried on a unit": every claim of src/tested.ts, the tried ones with when and how. */
export function TriedList() {
  const tried = CLAIMS.filter((c) => isTested(c.id));
  const notYet = CLAIMS.filter((c) => !isTested(c.id));
  return (
    <>
      <p>
        Everything this page says about a real unit, and whether it has been tried on one. The Demo unit doesn't
        count. {tried.length} of {CLAIMS.length} have been.
      </p>
      <h4>Tried</h4>
      <ul class="tried">
        {tried.map((c) => (
          <li key={c.id} id={`claim-${c.id}`}>
            {c.what}: {c.tested?.how} ({c.tested?.date}).
          </li>
        ))}
      </ul>
      <h4>Not yet tried</h4>
      <ul class="not-tried">
        {notYet.map((c) => (
          <li key={c.id} id={`claim-${c.id}`}>
            {c.what}.
          </li>
        ))}
      </ul>
    </>
  );
}

/** The held keys tried on a unit, by name ("MUTE"). */
const heldTried = [...LATCH_CLAIM_NAMES].filter(([c]) => LATCH_TESTED.has(c)).map(([, n]) => n);
const heldUntested = [...LATCH_CLAIM_NAMES.keys()].some((c) => !LATCH_TESTED.has(c));

export function HelpView(props: { report?: string; goDemo?: () => void; go?: (t: Tab, anchor?: string) => void }) {
  /** A tab (and a place in it) named in the text: a link when the page can go there. */
  const To = (p: { t: Tab; at?: string; children: ComponentChildren }) =>
    props.go ? (
      <button class="link" onClick={() => props.go?.(p.t, p.at)}>
        {p.children}
      </button>
    ) : (
      <>{p.children}</>
    );
  return (
    <section class="card help">
      <h2>Help</h2>
      <nav class="help-toc" aria-label="Help sections">
        {[
          ["start", "Start"],
          ["controls", "Controls"],
          ["v207", "What V2.07 adds"],
          ["firmware", "Firmware"],
          ["limits", "Limits"],
          ["tried", "Tried on a unit"],
          ["nothing", "Nothing happens?"],
          ["more", "More"],
          ["credits", "Credits"],
          ["privacy", "Privacy"],
        ].map(([id, t], i) => (
          <span key={id}>
            {i > 0 && " · "}
            <a href={`#help-${id}`}>{t}</a>
          </span>
        ))}
      </nav>

      <Sec id="start" title="Start">
        <p>
          <b>No SR-18 here?</b> On the start screen, press <b>Try the demo unit</b> (the others are under Other Demo
          units). It is an SR-18 simulated in this page: everything works on it, a little faster than on a real unit, and nothing is sent to any MIDI port.
          {props.goDemo && (
            <>
              {" "}
              <button class="link" onClick={props.goDemo}>
                Try the Demo unit now
              </button>
            </>
          )}
        </p>
        <p>
          <b>With your SR-18:</b> you need a MIDI interface for your computer (USB) with a MIDI IN and a MIDI OUT. Connect
          the SR-18's <b>MIDI OUT</b> to the interface's <b>IN</b>, and the interface's <b>OUT</b> to the SR-18's{" "}
          <b>MIDI IN</b>. Turn the volume down. On the start screen press <b>Connect</b> (allow SysEx when the browser
          asks), then choose the interface in <i>MIDI in</i> and <i>MIDI out</i>: the page never
          picks a port for you, and never changes it by itself.
        </p>
        <p>
          <b>Browser:</b> Chrome or Edge on a desktop or laptop computer. Firefox
          <IfUntested claim="midi.permission">
            {" "}
            <Untested claim="midi.permission" />
          </IfUntested>{" "}
          needs a site permission for MIDI.
          Safari (Mac, iPhone, iPad) has no Web MIDI: only the Demo unit works there.
        </p>
        <p id="help-demo">{DEMO_SOUND_HELP} Its pads play the factory sounds from a ROM backup in this browser, if there is one.</p>
        <p>
          <b>The first three things to do:</b>
        </p>
        <ol>
          <li>
            <b>Connect</b> on the start screen: choose the MIDI ports and press <b>Check unit</b>. It says whether the unit runs V2.07, or stock firmware (which answers nothing). No unit? <b>Try the demo unit</b>.
          </li>
          <li>
            On stock firmware: the <b>Firmware</b> tab (or <b>Put V2.07 on it</b> on the start screen) puts V2.07 on, from
            Alesis' own 1.02 update file that you download.
          </li>
          <li>
            <b>Back up</b> before changing anything, in the <b>Backup &amp; restore</b> tab: your patterns, songs and Drum Sets
            (the SEND OUT MIDI capture), and the factory sounds (the ROM backup).
          </li>
        </ol>
      </Sec>

      <Sec id="controls" title="Controls">
        <ul>
          <li>
            <b>Mouse and touch:</b> buttons do what they say. On the Panel a key goes down when you press it and
            up when you let go, as on the unit. Shift-click MUTE, TAP, ROLL, ERASE, REC, PATTERN/SONG or FILL (or turn Latch on, then
            click it) to hold it down; click it again, press Release all, or press Escape to let go. Hold MUTE, then
            press DRUM, PERC or BASS to mute that layer; hold TAP and turn the dial to change the tempo.
          </li>
          <li>
            <b>The VALUE / TEMPO dial</b>
            <IfUntested claim="dial.inc-dec">
              {" "}
              <Untested claim="dial.inc-dec" />
            </IfUntested>
            : drag round it, use the mouse wheel or trackpad over it, or click it and
            use the arrow keys. Each step is one press of INC or DEC; steps wait their turn and the number on the dial
            shows how many are still to go.
          </li>
          <li>
            <b>Computer keys:</b> Tab moves between controls; Enter or Space presses the one in focus; the arrow keys turn
            the dial when it has the focus; Escape lets go of every held key.
          </li>
          <li>
            <b>A dimmed control</b> can't be used just now. The reason is next to it, or shows when you point at it: most
            often another job of the page is using the unit, or the unit hasn't answered yet.
          </li>
          <li>
            <b>
              <UntestedTag />
            </b>{" "}
            marks everything not yet tried on a real SR-18 through this page. The Demo unit doesn't count. Tried on a
            unit, below, lists every claim the page makes.
          </li>
        </ul>
      </Sec>

      <Sec id="v207" title="What V2.07 adds">
        <p>
          V2.07 is Alesis' own last firmware, 1.02, with one thing added: a small part that answers this page over MIDI.
          Everything you play on the SR-18 works as before: patterns, songs, Drum Sets, sounds and MIDI.
        </p>
        <p>With it, and only with it, this page can:</p>
        <ul>
          <li>back up the 32 MB of factory sounds, and listen to them in Sounds;</li>
          <li>put your own samples on a user Drum Set's pads (Drum Sets), and put the factory sounds back;</li>
          <li>restore your patterns, songs and Drum Sets from a backup;</li>
          <li>show the unit's screen, its indicators and lights, and work its keys and dial from the computer (Panel).</li>
        </ul>
        <p>On stock firmware the SR-18 answers nothing to this page.</p>
      </Sec>

      <Sec id="firmware" title="Firmware">
        <ul>
          <li>
            <b>To see which firmware the unit runs:</b> switch it off, hold <b>SYSTEM SETUP</b> and switch it on. The
            screen shows VERSION (V1.02 is stock, V2.07 is ours), then SOUNDROM.
          </li>
          <li>
            <b>Update to V2.07:</b> the <To t="firmware" at="fw-file">Firmware tab</To>. You choose Alesis' 1.02 update file; the page builds V2.07 from it in the
            browser and checks it. Then: switch the unit off, hold REC, switch it on until the screen says Download Ready,
            tick on the page that it does, and the page sends it, about 3 minutes. <Untested claim="firmware.install-browser" />
          </li>
          <li>
            <b>Go back to stock 1.02:</b> the <To t="firmware" at="fw-goal">Firmware tab, "Go back to stock 1.02"</To>. The page first checks that the factory sounds
            are as they came: stock 1.02 can't put them back, so anything you changed must be put back first (
            <To t="backup" at="restore">Backup &amp; restore → Factory sound ROM</To>). <Untested claim="firmware.revert" />
          </li>
          <li>
            <b>Recovery:</b> if the unit stops at start-up after a write that stopped part-way,{" "}
            <To t="firmware" at="recovery">Recovery, in the Firmware tab</To>, rewrites
            the part of the sounds that broke, through Download Ready, from your ROM backup. <Untested claim="recovery.browser" />
          </li>
          <li>
            <b>This page:</b> version {typeof __PAGE_VERSION__ === "string" ? __PAGE_VERSION__ : "dev"}.
          </li>
        </ul>
      </Sec>

      <Sec id="limits" title="Limits">
        <ul>
          <li>
            The Panel's indicators and lights are read where the firmware keeps them
            <IfUntested claim="display.indicators">
              , <Untested claim="display.indicators" /> on a unit
            </IfUntested>
            ; the TEMPO light is drawn from the tempo, since its pulses are too short to read.
            <IfUntested claim="pads.light">
              {" "}
              Whether the pads or keys light up on an SR-18 is <Untested claim="pads.light" />.
            </IfUntested>
          </li>
          <li>
            Pads play at one fixed level from the page. Held down from the page on a unit:{" "}
            {heldTried.length ? heldTried.join(", ") : "none yet"}
            {heldUntested && (
              <>
                ; the other held keys are <UntestedTag />
              </>
            )}
            . RECORD SETUP is never sent (it froze a unit).
          </li>
          <li>
            After a key, the page can tell only whether the unit plays or not: it can't see what else the key did, except
            on the screen.
          </li>
          <li>The factory-sound backup takes about 8 h on a real unit (about 15 min a bank); new samples are heard after the unit is switched off and on.</li>
          <li>Writing the sounds replaces all your patterns, songs and Drum Sets (the page asks, and offers a backup first).</li>
          <li>One tab drives the unit at a time. Safari and phones can't reach a unit (no Web MIDI).</li>
          <li>
            The page can't tell a unit on stock firmware from a missing cable unless the SR-18's MIDI THRU is on (step
            1's cable test uses it). It can't see other MIDI gear on the same cable.
          </li>
          <li>
            The Akai XR20 (the same board) is recognised
            <IfUntested claim="xr20">
              ; everything on it is <Untested claim="xr20" />
            </IfUntested>
            .
          </li>
        </ul>
      </Sec>

      <Sec id="tried" title="Tried on a unit">
        <TriedList />
      </Sec>

      <Sec id="nothing" title="Nothing happens?">
        <p>The likely causes, most likely first:</p>
        <table class="help-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Cause</th>
              <th>How to tell, and what to do</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>N1</td>
              <td>The unit runs stock firmware</td>
              <td>Hold SYSTEM SETUP while switching it on: VERSION V1.02 means stock, which answers nothing. Put V2.07 on in the Firmware tab.</td>
            </tr>
            <tr>
              <td>N2</td>
              <td>A cable, or the wrong way round</td>
              <td>SR-18 MIDI OUT to the interface's IN, the interface's OUT to SR-18 MIDI IN. With the SR-18's MIDI THRU on, Check unit's cable test says whether the cables reach it.</td>
            </tr>
            <tr>
              <td>N3</td>
              <td>The wrong MIDI port</td>
              <td>Choose your interface in both MIDI in and MIDI out at the top. Some interfaces name the two sides differently, or have several ports.</td>
            </tr>
            <tr>
              <td>N4</td>
              <td>Another program has the port</td>
              <td>Close music software, MIDI monitors and other tabs of this page that use the interface (on Windows a port opens in one program only), then choose the port again.</td>
            </tr>
            <tr>
              <td>N5</td>
              <td>The unit is playing</td>
              <td>Reading the sounds is refused while it plays. Press STOP on the unit or on the Panel.</td>
            </tr>
          </tbody>
        </table>
        <p>
          The MIDI log (in the menu) shows every message sent (→) and what came back (←): no ← lines at all means
          nothing is reaching the page from the unit.
        </p>
        <p>
          Still stuck, or something is wrong? <A href={props.report ?? HELP_LINKS.issues}>Report a bug</A> on GitHub (it needs a free account
          there). The form opens with this page's version, the firmware and your browser filled in; please add the MIDI log
          (MIDI log, Copy as text).
        </p>
        <h4 id="help-nothing-firmware">While sending firmware (Download Ready)</h4>
        <FirmwareTrouble heading={false} />
      </Sec>

      <Sec id="more" title="More">
        <ul>
          <li>
            The SR-18's manuals: Alesis' <A href={HELP_LINKS.alesisPage}>SR18 page</A>, and its{" "}
            <A href={HELP_LINKS.alesisArchive}>old page, archived</A>, whose Downloads tab has the reference manual and
            the quick start guide.
          </li>
          <li>
            The install guide, step by step: <A href={HELP_LINKS.install}>INSTALL.md</A>.
          </li>
          <li>
            Alesis' own 1.02 update zip, which the Firmware tab needs: a copy at the{" "}
            <A href={HELP_LINKS.firmwareZip}>Internet Archive</A> (sr18-fw-1.02.zip; inside it, ld32-app-1.02.syx).
          </li>
          <li>
            A dump of the factory sound ROM (SOUNDROM V1.06d), for an owner with no ROM backup of their own: at the{" "}
            <A href={HELP_LINKS.soundRom}>Internet Archive</A>. Its .tar imports in Backup &amp; restore; it is the
            factory sound ROM, not your own unit's backup.
          </li>
          <li>
            The source code of V2.07, with a script that builds the same file:{" "}
            <A href={HELP_LINKS.firmware}>firmware</A>.
          </li>
          <li>
            This page's source, its README and plan: <A href={HELP_LINKS.source}>sr18-librarian on GitHub</A>.
          </li>
          <li>
            How the SR-18 works inside (the firmware, the memory, the sounds, the update format):{" "}
            <A href={HELP_LINKS.findings}>our technical notes</A>.
          </li>
          <li>
            The same SR-18 work from a terminal: <A href={HELP_LINKS.jtxRemote}>jtx-remote</A>.
          </li>
        </ul>
      </Sec>

      <Sec id="credits" title="Credits">
        <p>
          Made by <A href={HELP_LINKS.me}>Jonno Downes</A>.
        </p>
        <table class="help-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Project</th>
              <th>Licence</th>
              <th>What it does here</th>
            </tr>
          </thead>
          <tbody>
            {CREDITS.map((c, i) => (
              <tr key={c.name}>
                <td>C{i + 1}</td>
                <td>
                  <A href={c.href}>{c.name}</A>
                </td>
                <td>{c.licence}</td>
                <td>{c.what}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Not made or endorsed by Alesis or Akai. Alesis, SR-18, SR18, Akai and XR20 are trademarks of their owners, used
          here only to say which unit the page is for.
        </p>
        <p>
          This page is free software under the <A href={HELP_LINKS.licence}>MIT licence</A>. Preact's licence, which
          comes with it: <A href={HELP_LINKS.notices}>third-party notices</A>.
        </p>
      </Sec>

      <Sec id="privacy" title="Privacy">
        <ul>
          <li>
            The page sends nothing anywhere (Report a bug opens GitHub, where you see what you send). Once loaded it can't make network requests at all (its security policy
            forbids them), and it has no analytics and no cookies.
          </li>
          <li>
            Files you choose (the firmware update, your WAVs, a backup to import) are read in this tab and never uploaded.
          </li>
          <li>
            What it keeps, in this browser only (its private file storage, per unit): the factory-sound backup (32 MB),
            your user-memory backups, each Drum Set built (with your samples) and the journal of a write in progress.
            Delete the backup in Backup &amp; restore, or clear this site's data in the browser to remove all of it.
          </li>
          <li>The MIDI log lives only in the open tab: it is gone when the tab closes, and copied only when you press Copy.</li>
          <li>It uses no microphone or camera.</li>
        </ul>
      </Sec>
    </section>
  );
}
