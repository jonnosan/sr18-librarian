/** The Firmware tab: V2.07 on and Alesis' own 1.02 back, in the kit's steps; what is this unit's own in them (the sound ROM's check before going back,
 *  the look whether every byte landed); and Recovery, which puts one sector of the sound ROM back through the same update mode. */
import { useEffect } from "preact/hooks";
import { Firmware as Steps } from "jtx-panel-kit/app/Firmware";
import { useLive } from "jtx-panel-kit/app/live";
import { Sending } from "jtx-panel-kit/app/Sending";
import type { InstallWords } from "jtx-panel-kit/app/words";
import { saveFile } from "jtx-panel-kit/files/save";
import { PortPicker } from "jtx-panel-kit/view/PortPicker";
import type { Report } from "jtx-panel-kit/core/report";
import { CLAIMS } from "../claims";
import { isXr20 } from "../core/builds";
import { duration } from "../jobs/job";
import { soundsChangedAt } from "../jobs/marks";
import { OVERRIDE_WORD, SECTORS, mayOverride } from "../jobs/stock";
import { RECOVERY_BLOCKS, UPDATE_MESSAGES } from "../loader/send";
import { SOUNDROM_V106D } from "../rom/factory";
import { recoverySectors, sectorWords } from "../recovery";
import { SECTOR } from "../loader/download";
import type { Tasks } from "../tasks";
import { BackupState, SaveMine } from "./Backup";
import { Addresses, Bar, Check, DemoBox, LINKS, Line, LinkTo, Out, Tag, type View, XR20_FIRMWARE, XR20_SOUNDS, Xr20, hex7, useModel, useTasks, whyNot } from "./bits";

/** As measured through the page on a unit, in seconds: the update, and one sector. */
const UPDATE_S = 210, SECTOR_S = 95, FASTER = 10;
const left = (whole: number, n: number, of: number, demo: boolean) => `about ${duration((whole * (of - n)) / of / (demo ? FASTER : 1))} left`;
const count = (n: number) => n.toLocaleString("en");

/** What the owner sees, what it most likely is and what to do, and whether our own unit showed it: also in Help. */
export const TROUBLES: readonly (readonly [see: string, attempt: string])[] = [
  ["The counter ends near 447k, and then nothing more", "That is as it should be: the sending is over. Switch the SR-18 off and on with no keys held, and go to the last step. (Our unit does this after every V2.07 install.)"],
  ["Download Ready, but the counter doesn't move while the page sends", "The page's messages don't reach the SR-18's MIDI IN. Check the cable from the interface's OUT to the SR-18's MIDI IN, and the output port that is chosen. (Not seen on our unit.)"],
  ["The counter stops half-way", "The sending was cut: a cable, the computer asleep, the tab closed, or Stop. Switch the unit off, hold REC and switch it on (Download Ready), and send all of it again. The part of the unit that does this is never written. (Seen on our unit, cut on purpose at 234K; the next one put it right.)"],
  ["csum! on the unit's screen", "A message arrived damaged. Switch the unit off, bring it to Download Ready again, and send all of it again. (Seen on our unit once, from a wrongly made test message, not in an install.)"],
  ["No Download Ready when you switch it on", "REC wasn't held from the start. Switch it off, hold REC, switch it on, and keep holding REC until the screen says Download Ready. (Not seen on our unit.)"],
  ["The last step finds bytes of V2.07 missing, or Failed flashed on the unit's screen", "The unit took an erase for failed and skipped the rest of that block. Bring it to Download Ready and send all of V2.07 again, never a part of it. (Seen on our unit once, 25 Dec 2026: 64 bytes; another whole install put it right.)"],
];
const VERSION = <>To see the version: switch the SR-18 off, hold SYSTEM SETUP and switch it on. The screen shows VERSION and the number, and then SOUNDROM</>;

function wordsOf({ t }: View): InstallWords {
  const { m } = t, f = m.install, on = f.way === "on", { images, practice } = f, u = practice ? (m.demoNow ?? null) : null;
  return {
    on: <>V2.07 is Alesis' last firmware, 1.02, with one thing added: a small part that answers this page over MIDI. About 5 minutes. Nothing is lost.</>,
    off: <>Alesis' own 1.02, as it is. The sound ROM is checked first. About 5 minutes, and the minutes of that check. You lose everything on this page that needs V2.07.</>,
    who: <>
      <dl class="facts">
        <dt>For</dt><dd>{on ? <>an Alesis SR-18 on firmware V1.02. V1.01: <Tag of="firmware.from-1.01" />.</> : "an SR-18 on V2.07 that you want back as Alesis made it."} {VERSION}.<br />Akai XR20: the same board, but never tried on one <Tag of="xr20" />. The page doesn't stop you.</dd>
        <dt>Not for</dt><dd>the SR-16, an SR-18 on any other version, or anything else.{on && " If your unit answers this page as V2.07 already, there is nothing to do."}</dd>
        <dt>You need</dt><dd>a USB MIDI interface that passes SysEx in both directions, and two MIDI cables (the interface's OUT to the SR-18's MIDI IN, the SR-18's MIDI OUT to the interface's IN); Chrome or Edge on a computer; Alesis' own 1.02 update file (a step below says where it is){!on && "; and the unit answering as V2.07, for the check"}.</dd>
        <dt>Time</dt><dd>about 3½ minutes of sending, and then the unit is switched off and on.</dd>
        <dt>What is lost</dt><dd>{on ? <>nothing in the sound ROM. Your patterns, songs and Drum Sets stayed as they were, byte for byte, when it was tried on a unit. <Tag of="firmware.user-memory" /> Save them first all the same.</>
          : <>the Panel, the ROM backup, reading the sounds from the unit, writing Drum Sets, and writing your patterns and songs back. Install V2.07 again to have them back. The sound ROM stays as it is, and your patterns, songs and Drum Sets stayed byte for byte when it was tried on a unit. <Tag of="firmware.user-memory-stock" /></>}</dd>
      </dl>
    </>,
    risks: [
      <><b>It stops half-way</b> (a cable out, the computer asleep): the unit starts to a blank screen. Do it again: Download Ready, the part of the SR-18 that takes updates, is never written by this page, so it can always be done again. <Tag of="firmware.resend" /></>,
      ...(on ? [<><b>A few bytes stay blank.</b> Rarely, the unit takes an erase for failed and skips the rest of that block (seen once on ours). The last step looks at every byte. If any are missing, all of it is sent again. <Tag of="firmware.verify" /></>] : [<><b>After it, this page can't reach the unit any more.</b> Whatever it should still put back (the factory sounds, your patterns and songs) needs V2.07 on the unit first.</>]),
      <><b>The unit starts, but the page hears nothing:</b> {on ? "it is still on the original firmware, or a cable is wrong. The last step tells them apart." : "that is as it should be. The original firmware answers nothing."}</>,
    ],
    own: <><p>The SR-18 sends its patterns, songs and Drum Sets out of its MIDI OUT, and this page keeps them. The original firmware does that too. You can write them back later, in Backup &amp; restore, while the unit runs V2.07.</p><SaveMine t={t} bare /></>,
    ownTick: "My patterns, songs and Drum Sets are saved, or there is nothing to keep.",
    file: {
      name: "ld32-app-1.02.syx", accept: ".syx,application/octet-stream",
      get: <>
        <ol>
          <li>Alesis doesn't offer its 1.02 update any more. A copy of Alesis' own zip is kept at the <Out to={LINKS.update}>Internet Archive</Out>: <code>sr18-fw-1.02.zip</code>, 223 KB.</li>
          <li>On a Mac, double-click the zip. On Windows, right-click it and choose Extract All.</li>
          <li>Choose the file <code>ld32-app-1.02.syx</code> from it, here.</li>
        </ol>
        {isXr20(m.found) && <Xr20 found={m.found}>{XR20_FIRMWARE}</Xr20>}
        {images && !practice && (images.off.bytes.length ? <p><LinkTo id="save-v207" onClick={() => images && saveFile("sr18-v2.07.syx", images.on.bytes)}>Save the V2.07 that was made from it</LinkTo> (you don't need to).</p> : <p id="is-v207">This file is V2.07 already: nothing had to be made. It can be installed as it is, but there is no way back in it.</p>)}
      </>,
    },
    find: [
      <>Switch the SR-18 off.</>,
      <>Hold REC and switch it on. Keep holding REC until its screen says <b>Download Ready</b>.</>,
      <>The page can't see that screen, and in Download Ready the unit answers nothing. So go on only when you have read it there.</>,
    ],
    sending: {
      none: <>{count(UPDATE_MESSAGES)} messages, about {duration(UPDATE_S / (practice ? FASTER : 1))}{practice && ` (the pretend unit is ${FASTER} times faster)`}. The unit's own counter climbs as it writes.{u && <> <label class="inline"><input id="fw-misjudge" type="checkbox" checked={u.sim.misjudgeErase.has(0x40000)} onChange={(e) => { if (e.currentTarget.checked) u.sim.misjudgeErase.add(0x40000); else u.sim.misjudgeErase.delete(0x40000); f.tell(); }} /> Let the pretend unit skip a few bytes, as ours did once</label></>}</>,
      running: (n, of) => `${count(n)} of ${count(of)} messages, ${left(UPDATE_S, n, of, practice)}. The unit's own counter climbs as it writes. You can use another program meanwhile, but keep the computer on and this tab open.`,
      done: on ? "All of it was sent. Our unit's counter ended at 447k." : "All of it was sent.",
      stopMeans: (n) => `After ${count(n)} of ${count(UPDATE_MESSAGES)} messages the unit holds only a part of the firmware. It won't start properly until all of it has been sent again.`,
      stuck: <p><b>Look at the unit's counter.</b> If it stands still too, press Stop. Then switch the unit off, and do the last steps again.</p>,
    },
    broken: [<>The unit may start to a blank screen, or say nothing. That is put right by sending all of it again.</>],
    took: [], tookBack: null, first: null, // the last step is this page's own (Took)
    troubles: TROUBLES,
  };
}

/** The step before going back: is the sound ROM factory? */
function StockSounds({ t, go }: View) {
  const { m, files, stock: s } = t, f = m.install, r = s.result, p = m.place, changed = p ? soundsChangedAt(p) : null, demo = m.demoNow;
  useTasks(s, files);
  const real = !f.practice, wrong = real === (m.mode === "demo"), may = p ? mayOverride(p, r, files.ok) : false, busy = !!s.checking, at = (iso: string) => new Date(iso).toLocaleString();
  if (real && f.images && !f.images.off.bytes.length) return <p class="bad" id="not-stock">Going back needs Alesis' own file, <code>ld32-app-1.02.syx</code>, and not V2.07. Choose that one in the step before.</p>;
  return (
    <>
      <p>The original firmware can't put the factory sounds back, and with it on the unit this page can't either. Samples that a Drum Set put there would stay until the unit runs V2.07 again. So the page looks first.</p>
      <p class="mute">The unit must be switched on in the usual way, answer as V2.07, and stay stopped. It makes a sum of each of its {SECTORS} sound-ROM sectors, and the page compares them with the factory ones it knows: {SOUNDROM_V106D.name}, from one unit. Other sound-ROM versions: <Tag of="soundrom.other-versions" />. You need no ROM backup for it.</p>
      <Xr20 found={m.found}>{XR20_SOUNDS}</Xr20>
      {f.practice && <p id="sounds-practice">On the pretend unit you can go on without it.</p>}
      {wrong ? (real ? <><p>Connect your SR-18 for it.</p><button id="stock-connect" onClick={() => void m.connect()}>Choose the MIDI ports</button></> : null) : <>
        {!m.link.ports || m.link.ports.link === "open" ? null : <PortPicker ports={m.link.ports} />}
        <button id="stock-check" class={r.is === "none" ? "main" : ""} disabled={busy || !p || !!m.link.holds || !!m.link.hushed} onClick={() => void s.check()}>{r.is === "none" ? "Check the sound ROM" : "Check again"}</button>
        {!p && !busy && <p class="mute">Waits: {whyNot(m)}.</p>}
        {demo && <DemoBox>
          <button class="small" id="demo-sound" disabled={busy} onClick={() => s.demoEdit()}>{s.demoEdited ? "Put that sound back" : "Change one of its sounds"}</button>
          <Check id="demo-v106d" on={s.builtIn} off={busy} set={(on) => s.compareWith(on)}>Compare it with a real SR-18's sounds</Check>
        </DemoBox>}
      </>}
      {s.checking && <div role="status"><Bar done={s.checking.k} total={s.checking.n} what="Sectors" /><p>{s.checking.against ? `${s.checking.k} of ${s.checking.n} sectors, against ${s.checking.against}` : "Asking the unit…"}</p></div>}
      <div id="stock-result">
        {s.lost && <p class="bad">The page has lost the unit since that check, so it doesn't count any more. Check again.</p>}
        {r.is === "failed" && <p class="bad" role="alert">{r.why}</p>}
        {r.is === "checked" && r.rep.matches && !s.lost && <p class="good">✓ All {SECTORS} sectors are the same as {r.set}: the sounds are the factory ones.</p>}
        {r.is === "checked" && !r.rep.matches && !r.rep.unknown && <>
          <p class="bad">Some of the unit's sounds are not the factory ones: {r.rep.differ.length} of {SECTORS} sectors differ from {r.set}.</p><Addresses sectors={r.rep.differ} />
          {files.ok ? <p>A Drum Set changed them. <LinkTo id="to-factory" onClick={() => go("backup", "factory")}>Put the factory sounds back</LinkTo>, while the unit runs V2.07, and then check again.</p>
            : <p>A Drum Set changed them. <b>Putting them back needs this unit's own whole ROM backup</b>, and there is none in this browser. If it is on another computer or in a file, bring it in under <LinkTo onClick={() => go("backup", "rom-backup")}>Backup &amp; restore</LinkTo>. Until the sounds are back, the way to the original firmware stays shut. The unit can stay on V2.07 as long as you like.</p>}
        </>}
        {r.is === "checked" && r.rep.unknown && (r.own ? <p class="bad">{r.rep.differ.length} of {SECTORS} sectors differ from the backup in this browser too: it isn't this unit's backup, so the page can't tell what was changed.</p> : <>
          <p class="unknown">This unit's sound ROM isn't the one that this page knows ({r.set}): {r.rep.differ.length} of {SECTORS} sectors differ. It is another sound-ROM version, or its banks are other ones. That alone doesn't mean that anything was changed.</p>
          {files.ok ? <button class="main" id="stock-own" disabled={busy} onClick={() => void s.check(true)}>Compare with this unit's own backup</button> : <p>To know that, the page needs this unit's own whole ROM backup in this browser, and there is none.</p>}</>)}
        {r.is === "silent" && <p class="unknown">The unit doesn't answer as V2.07{r.error && " (it answers with an error: switch it off and on, and check again)"}. Either it runs the original firmware already, and there is nothing to check. Or it is in Download Ready: switch it on in the usual way. Or the cables or ports are wrong.</p>}
        {changed && (r.is === "silent" || (r.is === "checked" && r.rep.unknown)) && <p class="bad" id="stock-changed">This page changed this unit's sounds, or found them changed ({at(changed)}), and no check since has found them all factory. So there is no way round the check: put the factory sounds back first.</p>}
        {may && r.is === "silent" && <Check id="stock-silent" on={s.typed === "yes"} set={(on) => s.say(on ? "yes" : "")}>The unit runs the original firmware already, or I accept going back without the check: samples that were changed then stay in the unit until it runs V2.07 again</Check>}
        {may && r.is === "checked" && <label class="pick">If a Drum Set did change sounds, they stay in the unit until it runs V2.07 again. Type {OVERRIDE_WORD} to go back all the same<input id="stock-word" type="text" autocomplete="off" size={8} value={s.typed} onInput={(e) => s.say(e.currentTarget.value)} /></label>}
      </div>
    </>
  );
}

/** Whether every byte is on the unit, in words. */
function Landed({ t }: { t: Tasks }) {
  const l = t.took.landed;
  if (t.took.is === "checking") return <p class="busy" role="status">Checking every byte of V2.07 on the unit…</p>;
  if (!l) return null;
  if (l.is === "whole") return <p class="good" id="landed">✓ Every byte of V2.07 is on the unit. <Tag of="firmware.verify" /></p>;
  if (l.is === "unknown") return <p class="bad" id="landed">The check of its bytes broke off: {l.why} <button class="small" onClick={() => void t.took.check()}>Check again</button></p>;
  return (
    <div id="landed"><p class="bad">Some of the firmware did not land: {l.bad.length} of its pieces of 128 KB differ ({l.bad.map(([at, n]) => `${hex7(at)} to ${hex7(at + n - 1)}`).join(", ")}).</p>
      <p>The unit sometimes takes an erase for failed and skips the rest of that block. Send all of V2.07 again, never a part of it: a block at the start of such a piece erases the whole piece.</p></div>
  );
}
function Took({ t, go }: View) {
  const { m, took } = t, f = m.install, on = f.way === "on", { practice } = f, here = m.mode === (practice ? "demo" : "unit"), answers = here && m.linked, torn = took.landed?.is === "torn";
  useTasks(took);
  const ask = <div class="row"><button id={on ? "fw-connect" : "fw-silent"} class={answers ? "" : "main"} disabled={took.is !== "none"} onClick={() => void took.ask()}>{practice ? "Switch the pretend unit off and on, and ask it" : on ? "Ask my SR-18" : "Ask it, to hear that it says nothing"}</button></div>;
  const again = <button class={torn ? "main" : ""} id="fw-again" disabled={f.busy} onClick={() => f.again()}>Send it again, all of it</button>;
  return on ? (
    <>
      <ol><li>Switch the SR-18 off and on, with no keys held.</li><li>Press the button here. The page then asks for up to a minute.</li></ol>
      {ask}
      {took.is === "asking" && !answers && <p class="busy" role="status">Asking the unit…</p>}
      {answers && <p id="fw-answer" class="good" role="status">✓ The unit runs {m.firmware}.</p>}
      {here && m.strange && <p id="fw-answer" class="bad" role="status">It answers, but not as V2.07: {m.firmware}.</p>}
      {answers && <Landed t={t} />}
      {answers && !took.landed && took.is === "none" && <div id="not-looked"><p class="unknown"><b>Nobody has looked yet whether every byte of it is there.</b> An answer alone doesn't show that.</p>
        {f.images?.on.bytes.length ? <button id="look-now" class="main" disabled={!!whyNot(m)} onClick={() => void took.check()}>Look at every byte</button> : <p>To find out, go back to the first step, and choose Alesis' file: the page then knows every byte.</p>}</div>}
      {torn && again}
      {answers && took.landed?.is === "whole" && <><p><b>First use:</b> turn the volume down a little, open the <LinkTo id="to-panel" onClick={() => go("panel")}>Panel</LinkTo>, and press a pad there. The SR-18 plays it, and its screen shows on the page.</p><p>Then make the <LinkTo onClick={() => go("backup", "rom-backup")}>ROM backup</LinkTo> (about 8 hours), before you write samples of your own.</p></>}
      {took.silent && !answers && <div id="fw-answer"><p class="bad">Nothing answered in a minute. What does the SR-18's screen show?</p>
        <ul><li><b>Download Ready, still:</b> it wasn't switched off and on. Do that, with no keys held, and ask again. Or the sending didn't reach it: send it again.</li>
          <li><b>A pattern, as usual:</b> most likely it still has the original firmware. {VERSION}. V1.02 means original: send it again. V2.07 means that it took, and the page doesn't hear the unit: look at the cables and the ports.</li></ul>{again}</div>}
      <p class="mute">What the unit itself must show: with SYSTEM SETUP held at power-on, VERSION and then V2.07. If its counter never climbed while the page sent, it wasn't in Download Ready, and nothing was changed.</p>
    </>
  ) : (
    <div id="fw-back">
      <ol><li>Switch the SR-18 off. Hold SYSTEM SETUP and switch it on: the screen must show VERSION, and then V1.02.</li><li>If you like, let the page ask it. The original firmware answers nothing, so silence is right.</li></ol>
      {ask}
      {took.is === "asking" && !answers && <p class="busy" role="status">Asking the unit for up to a minute…</p>}
      {took.silent && !answers && <p id="fw-answer" class="good" role="status">✓ Nothing answered, as it should be on the original firmware.</p>}
      {answers && <div id="fw-answer"><p class="bad">The unit still answers as {m.firmware}: it did not take the original firmware. Was it in Download Ready?</p>{again}</div>}
    </div>
  );
}
/** What the browser kept of the last install (install.ts `landedNote`), in words: here and at the top of the other tabs. */
export const NOTES = {
  unchecked: "V2.07 answers, but nobody has looked yet whether every byte of the last install landed.",
  torn: "The page looked at the last install of V2.07, and some of its bytes were missing on the unit. Send all of V2.07 again.",
  stock: "Alesis' own 1.02 was sent last, but the unit still answers as V2.07. If you haven't put V2.07 on it since, it didn't take 1.02: send that again.",
} as const;
/** V2.07 answers, but the page that sent it was closed before it looked at every byte; or its owner wants to know now. */
function LookAgain({ t }: { t: Tasks }) {
  const { m, took } = t, f = m.install, can = m.mode === "unit" && m.linked, sum = !!f.images?.on.bytes.length && !f.practice;
  useTasks(took);
  if (!can || f.busy || f.found || ["send", "check"].includes(f.walk.at)) return null;
  return (
    <section class="card" id="look-again">
      <h2>Is every byte of V2.07 on my unit?</h2>
      {!took.landed && took.note && <p class="unknown" id="look-note">{NOTES[took.note]}</p>}
      <p>{sum ? "Your unit makes sums of its firmware, and the page compares them with the V2.07 that was made from your file. Nothing is written." : "To find out, choose Alesis' file in the steps above (\"The maker's file\"): the page then knows every byte. Nothing is written."}</p>
      <button id="landed-check" disabled={!sum || took.is !== "none" || !!whyNot(m)} onClick={() => void took.check()}>Look at every byte</button>
      <Landed t={t} />
    </section>
  );
}

function Recovery(v: View) {
  const { t, go } = v, { m, files, sector: s } = t, r = m.recovery, { job } = r, { built } = s, demo = m.demoNow, holding = r.open;
  useTasks(s, files);
  useLive((again) => r.on(again), [r]);
  const running = job.running, done = job.state.is === "done", midi = m.mode === "unit";
  return (
    <section class="card" id="recovery">
      <h2>Recovery: one sector of the sound ROM <Tag of="recovery.browser" /></h2>
      {job.elsewhere && !running ? <p id="recovery-elsewhere"><b>Another tab of this page is putting a sector back. Leave the unit's power on</b>, and go on in that tab.</p> : <>
      {!holding && <>
        <p>Does the unit say "assert" when it starts, after a write that stopped half-way? Its update mode can write one sector (128 KB) of the sound ROM anew, from your ROM backup. It works even when the firmware doesn't start. The backup must be this unit's own, and whole.</p>
        <BackupState t={t} go={go} />
        <div class="row">
          <label class="pick">Sector <select id="sector" value={String(s.base)} onChange={(e) => s.choose(Number(e.currentTarget.value))}>{recoverySectors().map((x) => <option key={x} value={String(x)}>{sectorWords(x).replace(/^s/, "S")}</option>)}</select></label>
          <button id="sector-build" class={built ? "" : "main"} disabled={!files.ok || s.busy} onClick={() => void s.build()}>Make it from the backup</button>
        </div>
        <p class="mute">{s.named === s.base ? "✓ This is the sector that the stopped write named." : "Choose the one that the stopped write named: Drum Sets says which, and its link to here chooses it for you."} Flash address <code>{hex7(s.base)}</code>. Each bank of the backup has 8 sectors. The first 4 of bank 00 hold the firmware, not sounds.</p>
      </>}
      <Line said={s.said} id="sector-said" />
      {built && <p class="good" id="sector-built">✓ {sectorWords(built.sector).replace(/^s/, "S")} is made and checked ({Math.round(built.syx.length / 1024)} KB).</p>}
      {built && !holding && <div class="row">
        <button class="main" id="sector-begin" disabled={!m.place || !!m.link.holds || !!m.link.hushed} onClick={() => m.place && r.begin(m.place, built)}>Go on: bring the unit to Download Ready</button>
        <button id="sector-save" onClick={() => saveFile(`sr18-recovery-${hex7(built.sector).toLowerCase()}.syx`, built.syx)}>Save it as a file</button>
        {demo && <button id="sector-blank" onClick={() => s.blank(demo)}>On the demo unit: blank this sector</button>}
      </div>}
      {built && !holding && (m.link.hushed || r.said) && <p class="mute waits">Waits: {m.link.hushed ?? r.said}.</p>}
      {built && !holding && !m.place && <><p class="mute">Connect the unit first. It doesn't have to answer.</p><button id="sector-connect" onClick={() => void m.connect()}>Choose the MIDI ports</button></>}
      {built && !holding && midi && m.link.ports && m.link.ports.link !== "open" && <PortPicker ports={m.link.ports} />}
      {holding && built && <>
        {!done && !running && <ol><li>Switch the SR-18 off.</li><li>Hold REC and switch it on. Keep holding REC until its screen says <b>Download Ready</b>.</li><li>Then press the button here. The page can't see that screen, so it takes your word for it.</li></ol>}
        {r.mustGo && <p class="unknown" id="sector-off"><b>Switch the unit off now, and wait ten seconds.</b> The last try broke off, and the unit still holds a part of it. <button class="small" id="sector-was-off" onClick={() => r.wasOff()}>It is off, or has been since</button></p>}
        {demo && !done && !running && <DemoBox><button id="sector-demo-rec" onClick={() => { demo.powerCycle("REC"); s.tell(); }}>Switch it off, hold REC, switch it on</button><span>Its screen: <code>{demo.sim.screen()}</code></span></DemoBox>}
        <Sending job={job} of={RECOVERY_BLOCKS} ready={!r.mustGo && !r.looking && !m.link.elsewhere} label="It says Download Ready: send the sector" send={() => void r.send(built, demo)}
          none={r.looking ? "Looking at the backup once more. Nothing has gone out yet." : `${RECOVERY_BLOCKS} blocks, about ${duration(SECTOR_S / (demo ? FASTER : 1))}. The unit's own counter climbs as it writes.`}
          running={(n, of) => `${n} of ${of} blocks, ${left(SECTOR_S, n, of, !!demo)}. Leave the unit's power on, its cable where it is, and this tab open.`}
          done={`${sectorWords(built.sector).replace(/^s/, "S")} was sent. The unit's counter should end at ${count(Math.floor((built.sector + SECTOR - 1) / 1024))}k, without "download csum!".`}
          stopMeans={(n) => `After ${n} of ${RECOVERY_BLOCKS} blocks the sector is only partly written. It must be sent again, all of it.`}
          failed={(x) => <div id="sector-failed"><p class="bad">{x.why}</p><p>{x.confirmed} of {RECOVERY_BLOCKS} blocks went out, so the sector isn't whole. Switch the unit off, bring it to Download Ready again, and send all of it again.</p><button class="main" id="sector-again" onClick={() => job.reset()}>Send it again</button></div>} />
        {r.said && <p class="bad" role="alert">{r.said}</p>}
        {done && <p>Switch the SR-18 off and on, with no keys held. If its screen showed "download csum!", do it again.</p>}
        {!running && <div class="row"><button id="sector-end" class={done ? "main" : ""} onClick={() => { r.end(); if (demo) m.powerCycleDemo(); else if (done) m.expect(); }}>{done ? (demo ? "Switch the demo unit off and on" : "It was switched off and on: go on") : "Not now"}</button></div>}
      </>}
      {demo && built && !holding && <DemoBox><button id="sector-compare" onClick={() => void s.compare(demo)}>Compare the sector with the backup</button></DemoBox>}
      </>}
    </section>
  );
}

export function Firmware(v: View & { report: () => Report }) {
  const { t, report } = v, { m, files } = t, f = m.install, r = m.recovery;
  useModel(m);
  useTasks(files);
  useLive((again) => f.on(again), [f]);
  useLive((again) => r.on(again), [r]);
  // a Demo unit is there: whoever comes here with it wants to practise
  useEffect(() => { if (m.mode === "demo" && f.walk.at === "choose" && !f.practice && !f.busy && !f.needsOff) f.begin(f.way, true); }, [m.mode]);
  if (r.open || (r.job.elsewhere && !f.busy)) return <><h1>Firmware</h1><Recovery {...v} /></>;
  const engaged = f.busy || f.found || f.job.elsewhere;
  return (
    <>
      <Steps m={m} f={f} w={wordsOf(v)} device="SR-18" report={report} source={`https://github.com/${LINKS.repo}/tree/main/firmware`}
        claims={{ install: CLAIMS["firmware.install-browser"], back: CLAIMS["firmware.revert"], recovery: CLAIMS["firmware.resend"] }}
        more={{ sounds: { name: "Factory sounds", note: "checked", view: () => <StockSounds {...v} /> }, check: { name: "Did it take?", view: () => <Took {...v} /> } }} />
      {!engaged && <><LookAgain t={t} /><Recovery {...v} /></>}
    </>
  );
}
