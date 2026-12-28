/** The Backup & restore tab: the ROM backup; the patterns, songs and Drum Sets, saved and written back; the factory sounds put back. */
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { FilePick } from "jtx-panel-kit/app/FilePick";
import { PortPicker } from "jtx-panel-kit/view/PortPicker";
import { saveFile } from "jtx-panel-kit/files/save";
import { dumpSyx } from "../core/capture";
import { DEMO_LABEL, demoDump } from "../demo";
import { BROKEN_IMPORT, DEMO_SPEEDUP, UNIT_RATE } from "../jobs/backup";
import { putBackWord } from "../jobs/soundrom";
import { MIN_PER_SECTOR } from "../plan/slots";
import { BANK_BYTES, type DumpStatus, NUM_BANKS } from "../rom/dumpstore";
import { fromDirectory, fromFileList } from "../rom/transfer";
import { safetyText } from "../rom/sums";
import { sectorWords } from "../recovery";
import type { Tasks } from "../tasks";
import { folderPicker } from "../tasks/backup";
import { captureName } from "../tasks/user";
import type { WriteStep } from "../jobs/soundrom";
import { Addresses, Bar, Check, DemoBox, Fold, LINKS, Line, LinkTo, Out, PartWritten, Playing, Tag, type View, Waits, Writer, useTasks, whyNot } from "./bits";

const mb = (n: number) => (n / BANK_BYTES).toFixed(1);

/** Whether the ROM backup is a way back, for everything that needs it. */
export function BackupState({ t, go }: View) {
  const { files, backup } = t, s = files.safety;
  useTasks(files, backup);
  if (backup.running && !files.ok) return <p class="busy backup-state">ROM backup: it is being made just now. This is looked at again when it ends.</p>;
  if (!s) return <p class="mute backup-state">ROM backup: being looked at…</p>;
  return <p class={`backup-state ${s.ok ? "good" : "bad"}`}>{s.ok ? "✓ " : ""}ROM backup: {safetyText(s)}{!s.ok && <> <LinkTo onClick={() => go("backup", "rom-backup")}>Go to the ROM backup</LinkTo></>}</p>;
}
/** How far a write is. `user`: after the sound ROM the user memory is written too. */
export function Writing({ step, user, stop }: { step: WriteStep; user: boolean; stop(): void }) {
  return (
    <div class="writing" role="status">
      {step.step === "preparing" ? <p class="busy">{step.what}</p>
        : step.step === "scan" ? <><Bar done={step.n} total={step.of} what="Sectors checked" /><p>Checking the unit's sound ROM against the backup: {step.n} of {step.of} sectors.</p></>
        : step.step === "sectors" ? <><Bar done={step.k - 1} total={step.of} what="Sectors written" /><p>Sound ROM: {step.k - 1} of {step.of} sectors written. {step.verified !== null && <span class="good">✓ {sectorWords(step.verified)} checked.</span>} {step.eta}{user && " Then the user memory."}</p></>
        : <><Bar done={step.done} total={step.total} what="User memory" /><p>User memory: {Math.round((100 * step.done) / Math.max(step.total, 1))}%, written and then read back.</p></>}
      <p><b>Don't play the unit, don't send it MIDI, and leave its power on.</b>{step.step !== "user" && " A write that was stopped can go on: run it again."}</p>
      {step.step !== "user" && <button class="stop" onClick={stop}>Stop after this step</button>}
    </div>
  );
}

function Banks({ status, now }: { status: DumpStatus; now: number }) {
  return (
    <ol class="banks" aria-label="Banks">
      {status.banks.map((b) => {
        const part = Math.floor((100 * b.bytes) / BANK_BYTES);
        return <li key={b.bank} class={`${b.state} ${b.bank === now ? "now" : ""}`} title={`bank ${b.bank}: ${b.state === "done" ? "done" : `${part}%`}`}><span>{String(b.bank).padStart(2, "0")}</span><b>{b.state === "done" ? "✓" : b.state === "part" ? `${part}%` : "·"}</b></li>;
      })}
    </ol>
  );
}
function RomBackup({ t, go }: View) {
  const { m, files, backup: b, asking } = t, folder = useRef<HTMLInputElement>(null), s = b.running && b.progress ? b.progress.status : files.status, whole = files.status?.done === NUM_BANKS, torn = files.torn && !b.running, holds = !b.running && !b.busy ? m.link.holds : null, demo = m.mode === "demo";
  const p = b.running ? b.progress : null, some = b.stored > 0 || !!files.status?.sums, off = b.running || !!b.busy, shut = off || !!holds, e = b.end, kept = files.kept, { label } = m;
  const remove = async () => {
    const beside = [kept.dumps.length && "the patterns, songs and Drum Sets that you saved", kept.drumsets && "the Drum Sets that were written", kept.notes && "the notes of the writes"].filter(Boolean).join(", ");
    if (await asking.ask({ lines: [`Delete the ROM backup “${label}” from this browser?`, "It took about 8 hours to make, and it is the only way back after a write. Save it as a file first if you may want it again.", ...(beside ? [`Only the ROM backup goes. What else lies here under this name stays: ${beside}.`] : [])], yes: "Delete it", no: "Keep it" })) void b.remove(label);
  };
  const removeAll = async () => {
    const what = [some && "the ROM backup (about 8 hours to make, and the only way back after a write)", ...kept.dumps.map((n) => `your patterns, songs and Drum Sets, saved as ${n}`),
      kept.drumsets && `${kept.drumsets} Drum Set${kept.drumsets === 1 ? "" : "s"} that ${kept.drumsets === 1 ? "was" : "were"} written, with your samples in ${kept.drumsets === 1 ? "it" : "them"}`, kept.notes && "the notes of how far a write got"].filter(Boolean);
    if (await asking.ask({ lines: [`Delete everything that this browser keeps for “${label}”?`, `These go: ${what.join("; ")}.`, "Save as files what you may want again. The .tar file of the ROM backup holds only the ROM backup."], yes: "Delete all of it", no: "Keep it" })) void b.remove(label, "all");
  };
  const pickFolder = () => {
    const pick = folderPicker();
    if (pick) void b.takeFolder(async () => fromDirectory(await pick({ mode: "read" })));
    else folder.current?.click();
  };
  return (
    <section class="card" id="rom-backup">
      <h2>ROM backup</h2>
      <p>A copy of the unit's sound ROM (its built-in sounds): 32 MB in 32 banks, about 8 hours over MIDI, about 15 minutes a bank. It is kept in this browser, and you can save it as a file. Every write to the unit needs it, as the way back: make it before any write, while the sounds are still the factory ones.</p>
      {demo && <p class="mute">The demo unit runs {DEMO_SPEEDUP} times faster than a real one (about {((UNIT_RATE * DEMO_SPEEDUP) / 1024).toFixed(0)} KB/s), so the whole backup takes about a minute here instead of about 8 hours. Its sound ROM is a small made-up one, and one byte is spoiled on the way, so that you can see a sector read again.</p>}
      {m.stores.kind === "memory" && <p class="unknown" id="not-kept"><b>This browser can't keep files for this page</b> (a private window, perhaps), so the backup lasts only while this tab is open. Save it as a file when it is done.</p>}
      <label class="pick">Unit name
        <input id="unit-name" type="text" list="unit-names" value={m.label} disabled={off || demo || !!m.link.holds} onChange={(ev) => m.setLabel(ev.currentTarget.value)} />
        <datalist id="unit-names">{files.labels.map((l) => <option key={l} value={l} />)}</datalist>
      </label>
      <p class="mute">One backup for each unit: banks differ between units and firmware. If you have more than one SR-18, give each its own name.</p>
      {s && <Banks status={s} now={p?.bank ?? -1} />}
      <p id="backup-state" role="status">{p && p.ms > 2000 && `${((p.got * 1000) / p.ms / 1024).toFixed(2)} KB/s · `}{mb(b.stored)} of 32 MB{!whole && ` · ${b.running ? "" : "about "}${b.left} left`}{p && ` · ${p.checked} sector${p.checked === 1 ? "" : "s"} checked against the unit's own sum${p.rereads ? `, ${p.rereads} read again` : ""}`}</p>
      {b.running && <p><b>Don't play the unit, and send it no other MIDI.</b> Keep this tab in front. {b.awake ? "While it is in front, the page keeps the computer awake." : <span id="may-sleep">This browser doesn't let the page keep the computer awake just now, so turn off sleep in the computer's settings.</span>} If it stops, it goes on from there next time.</p>}
      <div class="row">
        {b.running ? <button id="backup-pause" onClick={() => b.pause()}>Pause</button> : !whole && !torn && <button class="main" id="backup-start" disabled={off || !!whyNot(m)} onClick={() => void b.start()}>{b.stored ? "Go on with the backup" : "Start the backup"}</button>}
        {whole && <button id="backup-tar" class={files.ok ? "main" : ""} disabled={off} onClick={() => void b.giveTar()}>Save as a .tar file</button>}
        {whole && folderPicker() && <button id="backup-folder" disabled={off} onClick={() => void b.giveFolder()}>Save as a folder</button>}
      </div>
      {torn && <p class="bad" id="backup-torn">{BROKEN_IMPORT}</p>}
      {!whole && !torn && !b.running && <Waits m={m} />}
      {e?.end === "paused" && <p id="backup-end">Paused. It goes on where it stopped, also another day.</p>}
      {e?.end === "stopped" && (e.playing ? <Playing t={t} what="Stopped." retry={() => void b.start()} /> : <p class="bad" id="backup-end" role="alert">{e.why}</p>)}
      {b.busy && <p class="busy" role="status">{b.busy}</p>}
      <Line said={b.said} id="backup-said" />
      {whole && !b.running && <div id="backup-whole">
        <p class={files.ok ? "good" : "bad"}>{files.ok ? "✓ Whole and checked: all 32 banks match their sums." : files.safety ? safetyText(files.safety) : "All 32 banks are in. They are being checked…"}</p>
        {!files.status?.sums && <button id="backup-sums" disabled={shut} onClick={() => void b.sums()}>Write the file with the sums (SHA256SUMS)</button>}
        {files.ok && <p>Next: <LinkTo onClick={() => go("backup", "usermem")}>save your patterns, songs and Drum Sets</LinkTo>, and then your own samples in <LinkTo onClick={() => go("drumsets")}>Drum Sets</LinkTo>.</p>}
      </div>}
      {!b.running && <Fold id="backup-files" name="Bring in a backup, or delete this one">
        <p>One that was saved from this page, or made by jtx-remote. Every bank is checked first. It then takes the place of this browser's backup of “{m.label}”.</p>
        <div class="row">
          <button id="import-folder" disabled={shut} onClick={pickFolder}>Bring in a folder</button>
          <FilePick id="import-tar" accept=".tar,application/x-tar" off={shut} take={(f) => void b.takeTar(f)}>Bring in a .tar file</FilePick>
          <input ref={folder} id="import-files" class="hide" type="file" tabIndex={-1} aria-hidden="true" {...({ webkitdirectory: true } as object)} onChange={(ev) => { const f = ev.currentTarget.files; if (f?.length) { const got = fromFileList(f); void b.takeFolder(() => got); } ev.currentTarget.value = ""; }} />
          {some && <button id="backup-remove" disabled={shut} onClick={() => void remove()}>Delete this backup from the browser…</button>}
          {files.labels.includes(label) && (kept.dumps.length > 0 || kept.drumsets > 0 || kept.notes) && <button id="remove-all" disabled={shut} onClick={() => void removeAll()}>Delete everything kept for “{label}”…</button>}
        </div>
        {holds && <p class="mute waits" id="files-wait">Waits: {holds}. The backup stays as it is meanwhile.</p>}
        <p id="factory-dump">No backup of your own? A dump of the factory sound ROM (SOUNDROM V1.06d) is kept at the <Out to={LINKS.soundRom}>Internet Archive</Out>. Bring in its .tar here. It is the factory sound ROM, not your own unit's: if your unit shows another SOUNDROM version (SYSTEM SETUP held at power-on), it isn't the same.</p>
      </Fold>}
    </section>
  );
}

/** Saving the patterns, songs and Drum Sets. `bare`: inside another part of the page. */
export function SaveMine({ t, bare }: { t: Tasks; bare?: boolean }) {
  const { m, capture: c } = t, d = c.last?.dump, elsewhere = !!m.link.holds && !c.listening, none = m.mode === "none" || !!m.link.elsewhere || !!m.link.hushed;
  useTasks(c, t.files);
  return (
    <div class="save-mine">
      {!bare && <p>The SR-18 can send all its patterns, songs and Drum Sets out of its MIDI OUT. This page listens and keeps them as a .syx file. Nothing is sent to the unit, and it works on the original firmware too. <Tag of="capture.send-out" /></p>}
      {!c.listening ? <><button id="save-mine" disabled={none || elsewhere} onClick={() => void c.start()}>Save my patterns, songs and Drum Sets</button>
          {(none || elsewhere) && <p class="mute waits">Waits: {m.link.holds ?? m.link.hushed ?? (m.mode === "none" ? "connect a unit, or start the demo unit" : "another tab of this page is using the unit")}.</p>}</>
        : <div class="warn">
          <p role="status"><b>Listening.</b> On the SR-18 press SYSTEM SETUP, go to page 17 (SEND OUT MIDI?) with PAGE, and press REC (ENTER). {c.packets > 0 && `${c.packets} packets so far.`}</p>
          <div class="row"><button id="save-stop" onClick={() => c.stop()}>Stop listening</button>{m.demoNow && <button id="demo-dump" onClick={() => m.demoNow?.sim.sendOutMidi(demoDump())}>Do that on the demo unit</button>}</div>
        </div>}
      {c.why && <p class="bad" role="alert">{c.why}</p>}
      {c.last && d && <div id="captured">
        <p class={d.complete ? "good" : "bad"}>{d.complete ? `✓ Captured ${d.at.toLocaleString()}: ${d.packets} packets, as many as the unit says it sent.` : `Not whole: ${d.packets} packets came, the unit says ${d.endCount}${d.badPackets ? `, and ${d.badPackets} were damaged` : ""}. Do it again.`}</p>
        {c.last.label !== m.label && <p class="unknown" id="captured-of">It is from “{c.last.label}”, not from “{m.label}”. The page doesn't write it to this one.</p>}
        {d.complete && c.last.kept !== null && (!c.last.kept || t.files.dumps.includes(captureName(d))) && <p>{c.last.kept ? "It is kept in this browser too." : <><b>This browser didn't keep it.</b> Save the file now.</>}</p>}
        {d.versions.length > 0 && <p class="mute">Its header names {d.versions.join(" and ")}: the firmware, then the sound ROM.{c.last.label === DEMO_LABEL && " The demo unit's is made up and always names V1.02."}</p>}
        <button id="save-syx" onClick={() => saveFile(captureName(d), dumpSyx(d))}>Save the .syx file</button>
      </div>}
    </div>
  );
}
function Mine({ t }: View) {
  const { m, files, capture, restore: r, backup, asking } = t, got = capture.whole, off = !!r.writing, c = r.checked, at = r.source;
  useTasks(r);
  const drop = async (name: string) => {
    const { label } = m;
    if (await asking.ask({ lines: [`Delete ${name} from this browser?`, "It holds the patterns, songs and Drum Sets as they were on that day. Save it as a file first if you may want it again."], yes: "Delete it", no: "Keep it" })) (void backup.remove(label, { dump: name }), at?.from === "kept" && at.name === name && r.set({ source: null, checked: null }));
  };
  const save = async (name: string) => saveFile(name, await m.stores.open(m.label).read(name));
  const one = (id: string, on: boolean, choose: () => void, text: ComponentChildren) => <label class="opt" key={id}><input type="radio" name="mine" id={id} checked={on} disabled={off} onChange={choose} /> {text}</label>;
  return (
    <section class="card" id="usermem">
      <h2>Your patterns, songs and Drum Sets</h2>
      <h3>Save them</h3>
      <SaveMine t={t} />
      <h3 id="restore">Write them back <Tag of="restore.user-memory" /></h3>
      <p>Writes a saved copy into the unit in place of every pattern, song and Drum Set there, and reads it back. The unit takes it up the next time it is switched on.</p>
      {got && one("mine-captured", at?.from === "captured", () => void r.choose({ from: "captured" }), <>The one from this visit ({got.dump.at.toLocaleString()}, {got.dump.packets} packets)</>)}
      {files.dumps.map((n) => <div class="row kept" key={n}>{one(`mine-${n}`, at?.from === "kept" && at.name === n, () => void r.choose({ from: "kept", name: n }), <>Kept in this browser: <code>{n}</code></>)}
        <button class="small" aria-label={`Save ${n} as a file`} onClick={() => void save(n)}>Save</button><button class="small" aria-label={`Delete ${n}`} disabled={off || !!backup.busy || !!m.link.holds} onClick={() => void drop(n)}>Delete…</button></div>)}
      <FilePick id="mine-file" accept=".syx,application/octet-stream" off={off} take={(f) => void f.arrayBuffer().then((b) => r.choose({ from: "file", name: f.name, bytes: new Uint8Array(b) }))}>{got || files.dumps.length ? "Or choose a .syx file" : "Choose a .syx file"}</FilePick>
      {c && "refused" in c && <p class="bad" id="mine-refused" title={c.detail} role="alert">{c.refused}</p>}
      {c && !("refused" in c) && <>
        <p class="good" id="mine-checked">✓ {c.name}: {c.summary} ({c.blocks} blocks). The unit would take it whole.</p>
        <Check id="mine-replace" on={r.replace} off={off} set={(replace) => r.set({ replace })}>Replace ALL patterns, songs and Drum Sets on the unit with it</Check>
        <Check id="mine-alone" on={r.alone} off={off} set={(alone) => r.set({ alone })}>No other MIDI device is connected to the SR-18, and the unit is stopped</Check>
        <button class="main" id="mine-write" disabled={!r.can} onClick={() => void r.write()}>Write it to the SR-18</button>
        <Waits m={m} />
      </>}
      {r.writing && <div role="status"><Bar done={r.writing.done} total={r.writing.total} what="User memory" /><p>{Math.round((100 * r.writing.done) / Math.max(r.writing.total, 1))}%, written and then read back. <b>Leave the unit's power on.</b></p></div>}
      {r.end && (r.end.end === "done" ? <p class="good" id="mine-end">✓ Written and read back. Switch the SR-18 off and on to take it up.</p> : <p class="bad" id="mine-end" role="alert">{r.end.why}</p>)}
      {r.end?.end === "done" && m.demoNow && <DemoBox><button id="demo-mount" onClick={() => { const sim = m.demoNow?.sim; m.powerCycleDemo(); const n = sim?.userFiles().size ?? 0; m.say(`The demo unit took up ${n} user file${n === 1 ? "" : "s"} when it was switched on.`); }}>Switch it off and on</button></DemoBox>}
    </section>
  );
}

function FactorySounds({ t, go }: View) {
  const { m, files, factory: f } = t, off = !!f.step, e = f.end, n = f.bad?.length ?? 0, anyway = f.anyway, waits = !!whyNot(m) || !files.ok;
  useTasks(f);
  const alone = <Check id="factory-alone" on={f.alone} off={off} set={(on) => f.set({ alone: on })}>No other MIDI device is connected to the SR-18, and it stays stopped</Check>;
  return (
    <section class="card" id="factory">
      <h2>Factory sounds</h2>
      <p>Compares the unit's 252 sound-ROM sectors with your ROM backup (the unit makes a sum of each), and then writes back those that differ: your own samples come off, and the factory sounds return. <Tag of="restore.factory-rom" /></p>
      <BackupState t={t} go={go} />
      {files.factory && !off && !f.bad && <div class="warn" id="factory-stopped"><p><b>Putting the factory sounds back stopped half-way</b> ({new Date(files.factory.journal.started).toLocaleString()}). <PartWritten part={files.factory.part} /> Compare again and then put them back: it goes on from there.</p><Addresses sectors={files.factory.part} /></div>}
      <Writer stub={f.stub} set={(stub) => f.set({ stub })} off={off} />
      <button id="factory-compare" class={f.bad ? "" : "main"} disabled={off || waits} onClick={() => void f.compare()}>{f.bad ? "Compare again" : "Compare with my backup"}</button>
      {files.ok && !off && <Waits m={m} />}
      {f.step && <Writing step={f.step} user={false} stop={() => f.stop()} />}
      {!off && f.bad && e?.end !== "refused" && (n === 0 ? <p class="good" id="factory-same">✓ The unit's sound ROM is the same as your backup: there is nothing to put back.</p> : <div id="factory-differ">
        <p><b>{n} sector{n === 1 ? " differs" : "s differ"} from your backup.</b> Putting {n === 1 ? "it" : "them"} back takes about {n * MIN_PER_SECTOR[0]} to {n * MIN_PER_SECTOR[1]} minutes.</p>
        <Addresses sectors={f.bad} />{alone}
        <button class="main" id="factory-back" disabled={!f.alone || waits} onClick={() => void f.putBack()}>Put the factory sounds back</button>
      </div>)}
      {e?.end === "done" && <p class="good" id="factory-end">✓ {e.written} sector{e.written === 1 ? "" : "s"} put back. Switch the SR-18 off and on: after that the factory sounds play.</p>}
      {e?.end === "done" && m.demoNow && <DemoBox><button id="demo-reload" onClick={() => m.powerCycleDemo()}>Switch it off and on</button></DemoBox>}
      {(e?.end === "stopped" || e?.end === "failed") && <div class="warn" id="factory-end"><p><b>{e.end === "stopped" ? "Stopped." : `It broke off: ${e.why}`}</b> <PartWritten part={e.part} /></p><p>Compare again and put them back: it goes on from there. If the unit says "assert" when it starts, write that sector anew in <LinkTo onClick={() => (e.part[0] !== undefined && t.sector.choose(e.part[0], true), go("firmware", "recovery"))}>Recovery</LinkTo>.</p><Addresses sectors={e.part} /></div>}
      {e?.end === "refused" && <div id="factory-end"><p class="bad" role="alert">{e.why}</p>
        {e.sectors && !anyway && <Addresses sectors={e.sectors} />}
        {anyway && <div class="warn" id="factory-anyway">
          <p>Your backup holds the factory bytes for all {anyway.length} of them (checked against the page's own list), and {252 - n} of the 252 sectors are the same as in it. If these hold a Drum Set that was written some other way (with jtx-remote, or from another browser), they can be put back all the same. What they hold now is not kept.</p>
          <Addresses sectors={anyway} />
          <label class="pick">Type <b>{putBackWord(anyway.length)}</b><input id="factory-word" type="text" autocomplete="off" value={f.typed} onInput={(ev) => f.set({ typed: ev.currentTarget.value })} /></label>
          {alone}
          <button id="factory-anyway-go" disabled={!f.alone || waits || f.typed.trim() !== putBackWord(anyway.length)} onClick={() => void f.putBack(true)}>Put them back all the same</button>
        </div>}</div>}
    </section>
  );
}
export function Backup(v: View) {
  useTasks(v.t.files, v.t.backup, v.t.capture);
  return <><h1>Backup &amp; restore</h1><RomBackup {...v} /><Mine {...v} /><FactorySounds {...v} /></>;
}
