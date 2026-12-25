/**
 * The Firmware tab's words for an owner doing this once (web-editor B1, B2, B7): "Is this for me?" for each way
 * (V2.07 on, and back to stock 1.02), the risks box that is ticked before a send lights, and the "Nothing happens?"
 * table, which Help shows too. Words only: nothing here talks to a unit.
 *
 * The table keeps only what the page's code or our own unit's records support, and says which rows were seen on our
 * unit. The page can't see Download Ready (in it the boot loader answers nothing we know of): the owner confirms it.
 */
import type { ComponentChildren } from "preact";
import { IfUntested, Untested } from "./Untested";
import { isTested } from "../tested";

export const FW_LINKS = {
  source: "https://github.com/jonnosan/sr18-librarian/tree/main/firmware",
  /** A copy of Alesis' own SR-18 1.02 update zip (sr18-fw-1.02.zip, 223 KB, holding ld32-app-1.02.syx). */
  firmwareZip: "https://archive.org/details/alesis-sr18-firmware-1.02",
  /** A dump of the factory sound ROM (SOUNDROM V1.06d): its .tar imports in Backup & restore. */
  soundRom: "https://archive.org/details/alesis-sr18-sound-rom-v1.06d",
  /** The install guide in the repo. */
  install: "https://github.com/jonnosan/sr18-librarian/blob/main/INSTALL.md",
};

export function Ext(props: { href: string; children: ComponentChildren }) {
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer">
      {props.children}
    </a>
  );
}

/** "At your own risk", beside each way's heading. */
function OwnRisk() {
  return <span class="fw-own-risk">untested by others: at your own risk</span>;
}

/** What a firmware send does to user memory: each way's own claim (both tried on a unit, 25 Dec 2026). */
function UserMemory(props: { goal: "update" | "revert" }) {
  const claim = props.goal === "update" ? "firmware.user-memory" : "firmware.user-memory-stock";
  return isTested(claim) ? (
    <>a {props.goal === "update" ? "V2.07" : "stock 1.02"} send kept them byte for byte when it was tried on a unit</>
  ) : (
    <>
      not yet checked whether {props.goal === "update" ? "a firmware send" : "sending stock 1.02"} keeps them <Untested claim={claim} />
    </>
  );
}

/** M1: who the V2.07 update is for, what it needs, how long it takes, what is lost. */
export function UpdateForMe() {
  return (
    <section class="fw-forme" aria-labelledby="fw-forme-h">
      <h3 id="fw-forme-h">
        Is this for me? Put V2.07 on your SR-18 <OwnRisk />
      </h3>
      <dl class="facts">
        <dt>For</dt>
        <dd>
          Alesis SR-18, on firmware V1.02 (tried on a unit); V1.01 <Untested claim="firmware.from-1.01" />. To see yours: hold SYSTEM SETUP while you switch it on; the screen
          shows VERSION, then V1.02.
          <br />
          Akai XR20: the same board, but never tried on one <Untested claim="xr20" />. The page doesn't stop you: only if
          you accept that.
        </dd>
        <dt>Not for</dt>
        <dd>SR-16, SR-18 units on any other version, anything else. Already on V2.07 (Check unit says so): nothing to do.</dd>
        <dt>You need</dt>
        <dd>
          <ul class="fw-list">
            <li>
              a USB MIDI interface that passes SysEx both ways, and two MIDI cables (the interface's OUT to the SR-18's MIDI
              IN, the SR-18's MIDI OUT to the interface's IN)
            </li>
            <li>
              Chrome or Edge on a computer (Firefox: allowed, untried <Untested claim="midi.permission" />; Safari, iPhone
              and iPad: no Web MIDI)
            </li>
            <li>Alesis' own 1.02 update file (step 1 says where)</li>
          </ul>
        </dd>
        <dt>Time</dt>
        <dd>about 5 minutes: 3½ minutes of sending, then a restart</dd>
        <dt>What's lost</dt>
        <dd>
          nothing in the sound ROM. Your patterns, songs and Drum Sets: <UserMemory goal="update" />; step 0 saves them first all the same.
        </dd>
      </dl>
    </section>
  );
}

/** The go-back way's own short "is this for me": what is lost, and what is not known. */
export function RevertForMe() {
  return (
    <section class="fw-forme" aria-labelledby="fw-forme-h">
      <h3 id="fw-forme-h">
        Is this for me? Go back to stock 1.02 <OwnRisk />
      </h3>
      <dl class="facts">
        <dt>For</dt>
        <dd>an SR-18 on V2.07 that you want back as Alesis made it.</dd>
        <dt>You need</dt>
        <dd>Alesis' own 1.02 update file (step 1), the same cables, and the unit answering as V2.07 for step 2's check.</dd>
        <dt>Time</dt>
        <dd>the check of the sound ROM, then about 3½ minutes of sending, then a restart</dd>
        <dt>What's lost</dt>
        <dd>
          the V2.07 monitor, and with it everything on this page that needs it: the Panel, the ROM backup, Sounds, Drum
          Sets, and putting a saved copy of your patterns and songs back. Put V2.07 on again to have them back.
        </dd>
        <dt>What stays</dt>
        <dd>the sound ROM as it is: step 2 checks it is factory first, because stock 1.02 can't put it back.</dd>
        <dt>{isTested("firmware.user-memory-stock") ? "Your patterns" : "Not known"}</dt>
        <dd>
          {isTested("firmware.user-memory-stock") ? "patterns, songs and Drum Sets" : "what the send does to your patterns, songs and Drum Sets"}:{" "}
          <UserMemory goal="revert" />. Step 0 saves them; this page puts them back only while the unit runs V2.07.
        </dd>
      </dl>
    </section>
  );
}

/** M2: the risks, plainly, and the tick a send waits for. */
export function RisksBox(props: { goal: "update" | "revert"; ticked: boolean; onTick: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div class="fw-risks" role="note" aria-labelledby="fw-risks-h">
      <p id="fw-risks-h" class="fw-risks-h">
        ⚠ What can go wrong, and what undoes it
      </p>
      <ul class="fw-list">
        <li>
          The send stops half-way (a cable out, the computer asleep, Cancel): the unit stays in Download Ready, or starts
          saying nothing. Send again: the SR-18's boot loader, which runs Download Ready, is never written by this page,
          so a send can be repeated. <Untested claim="firmware.resend" />
        </li>
        {props.goal === "update" && (
          <li>
            The boot loader leaves a few bytes blank: rarely it takes a flash erase for failed and skips the rest of that
            block (seen once on our unit). After the send, step 4 checks every byte of V2.07 on the unit; if any are
            missing, send the whole of it again (never part). <Untested claim="firmware.verify" />
          </li>
        )}
        <li>
          The unit starts but the page hears nothing: it {props.goal === "update" ? "is still on stock" : "runs stock 1.02, as it should"}, or
          it wasn't restarted. Step 4 tells them apart.
        </li>
        {props.goal === "update" ? (
          <li>Sound ROM writes (the Drum Sets tab) are a separate step later, with their own backup first.</li>
        ) : (
          <li>
            After stock 1.02 this page can't reach the unit any more: anything it should still put back (the sound ROM, your
            patterns and songs) needs V2.07 on again first.
          </li>
        )}
      </ul>
      <p>This page is not from Alesis. Using it is at your own risk.</p>
      <label class="check">
        <input
          type="checkbox"
          checked={props.ticked}
          disabled={props.disabled}
          aria-label="I've read what can go wrong"
          onChange={(e) => props.onTick((e.target as HTMLInputElement).checked)}
        />
        I've read this
      </label>
    </div>
  );
}

/** One row of the table: what the owner sees, the likely cause, what to do, and whether our unit showed it. */
export const FW_TROUBLE: { id: string; see: string; likely: string; todo: string; ours: string }[] = [
  {
    id: "F1",
    see: "The counter ends near 447k, then nothing more",
    likely: "Normal: the send is over (the counter shows how far into the memory it has written)",
    todo: "Switch the SR-18 off and on with no keys held, then step 4",
    ours: "seen on our unit after a V2.07 send, 24 Dec 2026",
  },
  {
    id: "F2",
    see: "Download Ready, but the counter doesn't move while the page sends",
    likely: "The page's messages don't reach the SR-18's MIDI IN",
    todo: "Check the cable from the interface's OUT to the SR-18's MIDI IN, and the MIDI out port chosen at the top",
    ours: "not seen on our unit",
  },
  {
    id: "F3",
    see: "The counter stops part-way",
    likely: "The send was cut: a cable, the computer asleep, the tab closed, or Cancel (the page says when its send stops)",
    todo: "Switch off, hold REC and switch on (Download Ready), send again: the boot loader is never written",
    ours: "seen on our unit when cut on purpose at 234K (25 Dec 2026); the next whole send put it right",
  },
  {
    id: "F4",
    see: "csum! on the unit's screen",
    likely: "A message reached the unit damaged",
    todo: "Switch off, enter Download Ready again and send again",
    ours: "seen on our unit once, from a wrongly made test message (19 Dec 2026), not in a firmware send",
  },
  {
    id: "F5",
    see: 'No "Download Ready" at power-on',
    likely: "REC wasn't held from the moment it was switched on",
    todo: "Switch off, hold REC, switch on, and keep holding REC until the screen says Download Ready",
    ours: "not seen on our unit",
  },
  {
    id: "F6",
    see: "Step 4's check after the send finds bytes of V2.07 missing (the screen may have flashed Failed for a moment during the send)",
    likely: "The boot loader took a flash erase for failed and skipped the rest of that block, leaving it blank",
    todo: "Switch off, hold REC and switch on (Download Ready), and send the whole of V2.07 again: never part of it (a block at a 128 KB boundary erases the whole stretch)",
    ours: "seen on our unit once (25 Dec 2026: block 682, 64 bytes at flash 0x40000); another whole send put it right",
  },
];

/** M5 / B7: the "Nothing happens?" table, on the Firmware tab's send steps and in Help. */
export function FirmwareTrouble(props: { heading?: boolean }) {
  return (
    <div class="fw-trouble">
      {props.heading !== false && <h4 id="fw-nothing">Nothing happens?</h4>}
      <p class="muted small">
        The page can't see the unit's screen, and in Download Ready the SR-18 answers nothing the page knows of: what it
        shows is yours to read.
      </p>
      <div class="fw-table-wrap">
        <table class="help-table fw-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>You see</th>
              <th>Most likely</th>
              <th>Do</th>
              <th>On our unit</th>
            </tr>
          </thead>
          <tbody>
            {FW_TROUBLE.map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td>
                <td>{r.see}</td>
                <td>{r.likely}</td>
                <td>{r.todo}</td>
                <td>{r.ours}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
