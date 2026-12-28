/** The Drum Sets tab: the owner's own samples on a user Drum Set's pads, what that costs, and the write. */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { FilePick } from "jtx-panel-kit/app/FilePick";
import { saveFile } from "jtx-panel-kit/files/save";
import { play } from "../audio";
import { PADS as DRAWN, type PanelPad } from "../panel/layout";
import { PADS } from "../plan/bank";
import { type PadEntry, kb, kitLabel, otherRate, padBank, secs, setName } from "../plan/pads";
import { type Heard, heardOn } from "../sim/heard";
import { type Planned, WORD, padText } from "../tasks/drumset";
import type { DrumSetBuild } from "../tasks/files";
import type { Tasks } from "../tasks";
import { BackupState, SaveMine, Writing } from "./Backup";
import { Addresses, Check, Fold, LinkTo, PartWritten, Tag, type View, Waits, Writer, hex7, useTasks, whyNot } from "./bits";
import { captureName } from "../tasks/user";
import { dumpSyx } from "../core/capture";

/** the pads as they lie on the unit: 7 to 12 above 1 to 6 */
const LAID = [...DRAWN.slice(6), ...DRAWN.slice(0, 6)];

function PadFile({ t, pad, face, from }: { t: Tasks; pad: number; face: PanelPad; from: { now: number | null } }) {
  const d = t.drumsets, e = d.pads.get(pad), [over, setOver] = useState(false), name = padText(pad), off = d.locked;
  return (
    <label class={`padfile ${e ? "full" : ""} ${e?.problem ? "problem" : ""} ${over ? "over" : ""} ${off ? "off" : ""}`} data-pad={pad} title={e ? `${name}: ${e.name}` : `${name}: choose a WAV file, or drop one here`} draggable={!!e && !off}
      onDragStart={(ev) => { from.now = pad; ev.dataTransfer?.setData("text/plain", String(pad)); }}
      onDragOver={(ev) => { if (!off) (ev.preventDefault(), setOver(true)); }} onDragLeave={() => setOver(false)}
      onDrop={(ev) => {
        ev.preventDefault();
        setOver(false);
        const files = [...(ev.dataTransfer?.files ?? [])];
        if (files.length) void d.take(pad, files);
        else if (from.now !== null) d.move(from.now, pad);
        from.now = null;
      }}>
      <span class="top"><b>{face.name}</b><i>{padBank(pad).n}</i></span>
      <span class="file">{e ? e.name : "+ WAV"}</span>
      <input class="hide" type="file" accept=".wav,audio/*" aria-label={`File for ${name}`} disabled={off} onChange={(ev) => { const files = [...(ev.currentTarget.files ?? [])]; if (files.length) void d.take(pad, files); ev.currentTarget.value = ""; }} />
    </label>
  );
}
function PadRow({ t, pad, e }: { t: Tasks; pad: number; e: PadEntry }) {
  const d = t.drumsets, off = d.locked, busy = d.converting.length > 0;
  return (
    <li class={e.problem ? "problem" : ""} data-row={pad}>
      <b>{padText(pad)}</b> <code>{e.name}</code> <span class="mute">{kb(e.bytes.length)}{e.info && `, ${secs(e)}, ${e.info.rate} Hz ${e.info.channels === 1 ? "mono" : `${e.info.channels} channels`}`}{e.converted && ", converted in your browser"}</span>
      {e.problem && <span class="bad"> {e.unreadable ? "This file isn't audio that the page can read. Take it off." : `${e.problem}.`}</span>}
      {!off && <span class="row">
        {!e.converted && !e.unreadable && (e.problem || otherRate(e)) && <button class="small" disabled={busy} onClick={() => void d.convert([pad])}>Convert to 22 kHz mono</button>}
        {e.converted && <button class="small" onClick={() => d.undo(pad)}>Undo the conversion</button>}
        <select aria-label={`Move the file on ${padText(pad)}`} value="" onChange={(ev) => { const to = Number(ev.currentTarget.value); ev.currentTarget.value = ""; if (to) d.move(pad, to); }}><option value="">Move to…</option>{Array.from({ length: PADS }, (_, i) => i + 1).filter((p) => p !== pad).map((p) => <option key={p} value={String(p)}>{padText(p)}</option>)}</select>
        <button class="small" aria-label={`Take the file off ${padText(pad)}`} onClick={() => d.remove(pad)}>Take off</button>
      </span>}
    </li>
  );
}
function Pads({ t }: { t: Tasks }) {
  const d = t.drumsets, off = d.locked, [bank, setBank] = useState<"DRUM" | "PERC">("DRUM"), from = useRef<{ now: number | null }>({ now: null }).current, all = [...d.pads.values()];
  const convertible = [...d.pads].filter(([, e]) => !e.converted && !e.unreadable && (e.problem || otherRate(e))).map(([p]) => p);
  return (
    <section class="card" id="pads">
      <h2>1. Your files on the pads</h2>
      <div class="row">
        <label class="pick">User Drum Set <select id="kit" value={String(d.kit)} disabled={off} onChange={(e) => d.called({ kit: Number(e.currentTarget.value) })}>{Array.from({ length: 100 }, (_, k) => <option key={k} value={String(k)}>{kitLabel(k)}</option>)}</select></label>
        <label class="pick">Its name, 8 letters <input id="kit-name" type="text" value={d.name} maxLength={8} size={9} disabled={off} onInput={(e) => d.called({ name: setName(e.currentTarget.value) })} /></label>
        <label class={`btn ${off ? "off" : ""}`}>Add WAV files to the empty pads<input id="add-wavs" class="hide" type="file" multiple accept=".wav,audio/*" disabled={off} onChange={(e) => { const files = [...(e.currentTarget.files ?? [])]; if (files.length) void d.takeEmpty(files); e.currentTarget.value = ""; }} /></label>
      </div>
      <div class="row" role="group" aria-label="Pad bank">{(["DRUM", "PERC"] as const).map((b) => { const n = [...d.pads.keys()].filter((p) => padBank(p).bank === b).length; return <button key={b} id={`bank-${b.toLowerCase()}`} aria-pressed={bank === b} onClick={() => setBank(b)}>{b}{n > 0 && `: ${n} file${n === 1 ? "" : "s"}`}</button>; })}</div>
      <p class="mute">The pads lie as on the unit. Click one to choose a file, or drop files on it. Drag a file to another pad to move it.</p>
      <div class="padgrid">{LAID.map((face) => { const pad = bank === "DRUM" ? face.pad : face.pad + 12; return <PadFile key={pad} t={t} pad={pad} face={face} from={from} />; })}</div>
      {d.pads.size > 0 && <ul class="padfiles">{[...d.pads].sort(([a], [b]) => a - b).map(([p, e]) => <PadRow key={p} t={t} pad={p} e={e} />)}</ul>}
      {all.length > 0 && <p>{all.filter((e) => !e.problem).length} of {all.length} file{all.length === 1 ? "" : "s"} can go in as {all.length === 1 ? "it is" : "they are"}.{all.some(otherRate) && " A rate other than 22050 Hz plays at its own pitch, so converting it is up to you."}</p>}
      {convertible.length > 0 && <><button id="convert-all" disabled={off || d.converting.length > 0} onClick={() => void d.convert(convertible)}>Convert {convertible.length === all.length ? "all" : convertible.length} to 22 kHz mono</button><p class="mute">Your browser converts them. That hasn't been compared with jtx-remote's own conversion.</p></>}
      {d.converting.length > 0 && <p class="busy" role="status">Converting…</p>}
      {d.padNote && <p class="bad" id="pad-note" role="alert">{d.padNote}</p>}
    </section>
  );
}

const SHOW = 8;
function Names({ all, what }: { all: string[]; what: string }) {
  const [open, setOpen] = useState(false);
  return <>{(open ? all : all.slice(0, SHOW)).join(", ") || "none"}{all.length > SHOW && <> <LinkTo onClick={() => setOpen(!open)}>{open ? "show fewer" : `and ${all.length - SHOW} more ${what}`}</LinkTo></>}</>;
}
const kitName = (k: string) => { const [kind, n] = k.split(":"); return kind === "drum" ? (n ?? k) : `${n} (${kind === "aux" ? "PERC" : (kind ?? "").toUpperCase()})`; };
function Plan({ t, p }: { t: Tasks; p: Planned }) {
  const d = t.drumsets, { build, impact: im, users, keep } = p, [choosing, setChoosing] = useState<number | null>(null), n = build.plan.pads.length;
  const bySize = useMemo(() => [...p.samples].sort((a, b) => a.length - b.length || (a.id < b.id ? -1 : 1)), [p.samples]), used = new Set(build.plan.pads.map((x) => x.slot));
  return (
    <>
      <p><b>These factory sounds are replaced</b>, until you put them back from your backup: <Names all={im.sounds} what="sounds" />. Kits that use them: <Names all={im.kits.map(kitName)} what="kits" />.</p>
      <p id="plan-sum"><b>{n} sample{n === 1 ? "" : "s"}, {(im.bytes / 1e6).toFixed(2)} MB, in {im.sectors} sector{im.sectors === 1 ? "" : "s"}: about {im.minutes[0]} to {im.minutes[1]} minutes to write.</b></p>
      <p class="mute">Each file takes the place of one factory sample that is at least as big. The page chooses the one that fits best. "Change" lets you give up another one.</p>
      <div class="scroll"><table id="plan"><thead><tr><th>Pad</th><th>Your file</th><th>In place of the sample of</th><th>Its size</th><th>Plays as</th><th><span class="hide">Change</span></th></tr></thead><tbody>
        {im.pads.map((x) => {
          const mine = d.pins.get(x.pad) === x.slot, others = new Set([...d.pins].filter(([k]) => k !== x.pad).map(([, s]) => s)), open = choosing === x.pad;
          return (
            <tr key={x.pad}>
              <td>{padText(x.pad)}</td><td><code>{d.pads.get(x.pad)?.name ?? x.file.slice(3)}</code></td>
              <td>{open ? <select aria-label={`Factory sample for ${padText(x.pad)}`} value={x.slot} onChange={(e) => (d.pin(x.pad, e.currentTarget.value), setChoosing(null))}>
                {bySize.filter((s) => s.length >= x.bytes && !keep.has(s.id) && !others.has(s.id)).map((s) => <option key={s.id} value={s.id}>{(users.get(s.id) ?? []).join(", ") || "a sample that no sound uses"}, {kb(s.length)}, {s.id}{used.has(s.id) && s.id !== x.slot ? " (another pad's now)" : ""}</option>)}
              </select> : <>{x.usedBy.join(", ") || <span class="mute">no sound</span>} <code class="mute">{x.slot}</code>{mine && <span class="mute"> your choice</span>}</>}</td>
              <td>{kb(x.slotBytes)}</td><td>{x.host}</td>
              <td>{!d.locked && <><button class="small" aria-label={`${open ? "Keep" : "Change"} the factory sample for ${padText(x.pad)}`} onClick={() => setChoosing(open ? null : x.pad)}>{open ? "Keep it" : "Change"}</button>{mine && <> <button class="small" onClick={() => d.pin(x.pad, null)}>Let the page choose</button></>}</>}</td>
            </tr>
          );
        })}
      </tbody></table></div>
      <Fold id="plan-all" name="Every sound, kit and sector">
        <p><b>{im.sounds.length} sounds:</b> {im.sounds.join(", ")}. {im.hosts.length} of them play a new sample, one for each pad. {im.damaged.length} others share a sample that is replaced, and will sound different too.</p>
        <p><b>{im.kits.length} kits:</b> {im.kits.map(kitName).join(", ") || "none"}.</p>
        <p><b>Sectors:</b> <code>{build.plan.sectors.map(hex7).join(" ")}</code> (the sound directory last).</p>
        <p><b>User memory:</b> written after the sound ROM ({build.restore.blocks} blocks: the factory Setup, Drum Set {kitLabel(build.plan.kit)}, and the pattern and song that choose it). <LinkTo id="save-restore" onClick={() => saveFile(`sr18-bank-${kitLabel(build.plan.kit)}-restore.syx`, build.files.get("restore.syx") as Uint8Array)}>Save it as a file</LinkTo>, only to load this Drum Set again later without making it anew.</p>
      </Fold>
    </>
  );
}
function OnTheDemo({ t, b }: { t: Tasks; b: DrumSetBuild }) {
  const { m } = t, sim = m.demoNow?.sim, [n, setN] = useState(0), [heard, setHeard] = useState<Heard[] | null>(null);
  useEffect(() => {
    let live = true;
    if (sim) void heardOn(sim, b).then((h) => live && setHeard(h), () => undefined);
    return () => void (live = false);
  }, [sim, n, b]);
  if (!sim) return null;
  return (
    <div class="card demo" id="demo-heard"><div class="row"><b>Demo unit</b><button id="demo-cycle" onClick={() => (m.powerCycleDemo(), setN(n + 1))}>Switch it off and on</button></div>
      {heard && <><p>What it plays now:</p><ul>{heard.map((h) => <li key={h.text} class={h.ok ? "good" : "mute"}>{h.ok ? "✓ " : ""}{h.text}{h.sample && <> <button class="small" aria-label="Listen" onClick={() => h.sample && play(...h.sample)}>▶</button></>}</li>)}</ul></>}
    </div>
  );
}

export function DrumSets(v: View) {
  const { t, go } = v, { m, files, capture, drumsets: d } = t, { job, end } = d, stopped = files.drumset, off = !!d.step, got = capture.whole, mine = useRef<HTMLDivElement>(null);
  useTasks(d, files, capture);
  const recovery = (sector: number | undefined) => { if (sector !== undefined) t.sector.choose(sector, true); go("firmware", "recovery"); };
  const erasing = stopped?.journal.sectors.filter((s) => s.state === "erasing").map((s) => s.sector) ?? [];
  // what was asked for leads to what came of it
  useEffect(() => { if (d.step?.step === "preparing" || end) mine.current?.scrollIntoView?.({ block: "nearest" }); }, [d.step?.step === "preparing", end]);
  return (
    <>
      <h1>Drum Sets</h1>
      <p>Your own WAV files on the pads of one user Drum Set. Each takes the place of a factory sample in the sound ROM, until you put the factory sounds back from your backup. And writing the Drum Set <b>replaces all your patterns, songs and Drum Sets</b> on the unit.</p>
      {files.safety && !files.ok && <div class="unknown" id="needs-backup"><p><b>First you need a whole ROM backup of this unit</b>: the way back to its factory sounds, and what the plan is made from. It takes about 8 hours over MIDI.</p><BackupState {...v} /></div>}
      {stopped && !off && (
        <section class="card warn" id="drumset-stopped">
          <h2>A write stopped half-way</h2>
          <p>It began {new Date(stopped.journal.started).toLocaleString()}, with writer v{stopped.journal.stub}. {stopped.journal.finished ? "The sound ROM was written, but the user memory (the Drum Set) was not." : <PartWritten part={erasing} />}</p>
          {!stopped.journal.finished && <Addresses sectors={erasing} />}
          {stopped.build ? <p><b>Run it again</b> below. It checks every sector on the unit, reads what the stop left, and goes on (Drum Set {kitLabel(stopped.build.kit)} {stopped.build.name}, {stopped.build.sectors} sectors). After that you can plan another one.</p>
            : <p class="bad">What it was writing isn't in this browser any more. <LinkTo onClick={() => go("backup", "factory")}>Put the factory sounds back</LinkTo>. Or, if the unit says "assert" when it starts, write that sector anew in <LinkTo onClick={() => recovery(erasing[0])}>Recovery</LinkTo>.</p>}
        </section>
      )}
      <Pads t={t} />
      {d.pads.size > 0 && !stopped && (
        <section class="card" id="the-plan">
          <h2>2. What is replaced</h2>
          {d.planning && !d.planned && <p class="busy" role="status">Planning…</p>}
          {d.planNote && <p class="bad" id="plan-note">{d.planNote}</p>}
          {d.planned && <Plan t={t} p={d.planned} />}
        </section>
      )}
      {job && !d.done && !off && (
        <section class="card" id="before">
          <h2>3. Before writing{stopped && ": run it again"}</h2>
          <h3>Your patterns, songs and Drum Sets</h3>
          <p>All of them on the unit are replaced.</p>
          {got ? <p class="good">✓ Saved {got.dump.at.toLocaleString()} ({got.dump.packets} packets). <LinkTo onClick={() => saveFile(captureName(got.dump), dumpSyx(got.dump))}>Save the file</LinkTo></p>
            : <><SaveMine t={t} bare /><Check id="skip-mine" on={d.skip} set={(skip) => d.set({ skip })}>I don't need the patterns, songs and Drum Sets that are on the unit. They will be gone</Check></>}
          <h3>The way back</h3>
          <BackupState {...v} />
          <h3>The unit</h3>
          <p id="ready" class={d.ready ? (d.ready.ok ? "good" : "bad") : "mute"} role="status">{d.checking ? "Looking at the unit…" : !d.ready ? "Not looked at yet." : d.ready.ok ? `✓ V2.07, stopped. ${d.ready.note}` : d.ready.note}</p>
          <button id="look" disabled={d.checking || !!whyNot(m)} onClick={() => void d.look()}>Look whether the unit is ready</button>
          {m.demoNow && <button class="small" id="demo-run" onClick={() => { const sim = m.demoNow?.sim; sim?.setRunning(!sim.running()); d.set({ ready: null }); }}>On the demo unit: press {m.demoNow.sim.running() ? "STOP" : "PLAY"}</button>}
          <Writer stub={d.stub} set={(stub) => d.set({ stub, ready: null })} off={false} />
          <Check id="alone" on={d.alone} set={(alone) => d.set({ alone })}>No other MIDI device is connected to the SR-18 (a keyboard, a sequencer, a program that sends clock), and I won't play the unit while the page writes</Check>
          <label class="pick">Type {WORD} to go on<input id="erase-word" type="text" autocomplete="off" size={8} value={d.typed} onInput={(e) => d.set({ typed: e.currentTarget.value })} /></label>
          <div class="row"><button class="main" id="write" disabled={d.missing.length > 0 || d.checking || !!whyNot(m)} onClick={() => void d.write()}>{stopped ? "Run it again" : "Write to the SR-18"}</button></div>
          {d.missing.length > 0 ? <p class="mute" id="still">Still needed: {d.missing.join(", ")}.</p> : <Waits m={m} />}
        </section>
      )}
      <div ref={mine}>{(d.step || end) && (
        <section class="card" id="writing-it">
          <h2>4. Writing</h2>
          {d.step && <Writing step={d.step} user stop={() => d.stop()} />}
          {end?.end === "done" && d.done && <div id="written">
            <p class="good">✓ Done{end.written === 0 ? " (there was nothing left to write in the sound ROM)" : ""}. Switch the SR-18 off and on, and then choose user Drum Set {kitLabel(d.done.kit)} ({d.done.name}).</p>
            <p>The new samples only sound after it was switched off and on. <Tag of="bank.plays-after-power-cycle" /> To choose it on the unit: press DRUM SET, then PRESET/USER until USER is lit, then {String(d.done.kit).padStart(3, "0")} (three digits). No pattern chooses it by itself: an empty user pattern shows a factory pattern, with that one's Drum Set. <Tag of="bank.choose" /></p>
            <p>The patterns, songs and Drum Sets that were on the unit are gone from it. {got ? <><LinkTo onClick={() => go("backup", "restore")}>Write yours back</LinkTo> from the copy that you saved. That replaces this Drum Set as well, so save the Drum Set first if you want both.</> : "No copy of them was saved in this visit."}</p>
            <button id="another" onClick={() => d.another()}>Make another Drum Set</button>
            <OnTheDemo t={t} b={d.done} />
          </div>}
          {(end?.end === "stopped" || end?.end === "failed") && <div class="warn" id="write-end">
            <p><b>{end.end === "stopped" ? "Stopped." : `The write broke off: ${end.why}`}</b> <PartWritten part={end.part} /></p><Addresses sectors={end.part} />
            <p><b>Run it again</b>, above: it checks every sector on the unit, reads what the stop left, and goes on. Don't switch the unit off before it has finished. If it says "assert" when it starts, write that sector anew in <LinkTo onClick={() => recovery(end.part[0])}>Recovery</LinkTo>.</p>
          </div>}
          {end?.end === "refused" && <div id="write-end"><p class="bad" role="alert">{end.why}</p>{end.sectors && <><Addresses sectors={end.sectors} /><p>Use this unit's own ROM backup (Backup &amp; restore). If you know that this page wrote those sectors from another browser, put the factory sounds back from there first.</p></>}</div>}
        </section>
      )}</div>
    </>
  );
}
