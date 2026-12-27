/** The page: the kit's frame with the SR-18's own tabs in it. It has a frame of its own, and not the kit's ready-made page (app/panel), since much of it
 *  works without a unit, a silent unit is asked three times and not every second, and there are five demo units. */
import { useCallback, useEffect, useLayoutEffect, useState } from "preact/hooks";
import { useLive } from "jtx-panel-kit/app/live";
import { Question } from "jtx-panel-kit/app/Question";
import { Notice, Shell } from "jtx-panel-kit/app/Shell";
import { Start } from "jtx-panel-kit/app/Start";
import { Strip } from "jtx-panel-kit/app/Strip";
import { PowerOn, Trouble } from "jtx-panel-kit/app/Trouble";
import { noMidi } from "jtx-panel-kit/core/link";
import type { Report } from "jtx-panel-kit/core/report";
import { LogView } from "jtx-panel-kit/view/LogView";
import { PortPicker } from "jtx-panel-kit/view/PortPicker";
import { isXr20, productText } from "./core/builds";
import { DEMOS } from "./demo";
import type { CableResult } from "./jobs/cable";
import type { Tasks } from "./tasks";
import { Backup } from "./views/Backup";
import { DrumSets } from "./views/DrumSets";
import { Firmware, NOTES } from "./views/Firmware";
import { Front, Picture, Transport } from "./views/Front";
import { Causes, Help } from "./views/Help";
import { LET_GO, PanelTab, Words, brief } from "./views/PanelTab";
import { Sounds } from "./views/Sounds";
import { LINKS, Tag, type View, Xr20, useModel, useTasks } from "./views/bits";

declare const __BUILD__: string;
/** The page and its version. */
export const PAGE = `SR-18 Librarian ${__BUILD__}`;
export const TABS = [["start", "Start"], ["panel", "Panel"], ["sounds", "Sounds"], ["drumsets", "Drum Sets"], ["backup", "Backup & restore"], ["firmware", "Firmware"], ["log", "MIDI log"], ["help", "Help"]].map(([id, name]) => ({ id: id as string, name: name as string }));

/** No answer: the ports, the causes, the cable test. It was asked three times, and is asked again when its owner says so. */
function Silent({ t, go }: View) {
  const { m } = t, { ports } = m.link, open = !ports || ports.link === "open", [cable, setCable] = useState<CableResult | "running" | null>(null), note = m.keys?.state().note;
  if (m.link.elsewhere || m.link.powerOn) return <Trouble link={m.link} causes={null} />;
  const test = async () => { setCable("running"); setCable(await m.testCable().catch(() => null)); };
  return (
    <section id="trouble">
      <h1>{!open ? (ports?.link === "unplugged" ? "The MIDI port is unplugged" : "Choose the MIDI ports") : m.mode === "demo" ? "The demo unit does not answer" : "The unit does not answer"}</h1>
      {!open && ports?.link === "unplugged" && <p>Whatever used the unit has stopped. Plug it in again: the page goes back to the same port by itself. It never goes to another one by itself.</p>}
      {note?.bad && <p class="bad">{note.text}</p>}
      {ports && <><h2>Which ports</h2><PortPicker ports={ports} locked={m.link.holds ? `Not now: ${m.link.holds}.` : ""} /></>}
      {open && (!m.gaveUp && !m.unit?.session.answer ? <p class="busy" role="status">Asking the unit…</p> : <>
        <div class="row"><button class="main" id="ask-again" onClick={() => m.askAgain()}>Ask it again</button>{m.stock && <button id="demo-firmware" onClick={() => go("firmware")}>Put V2.07 on the demo unit</button>}
          <button id="cable-test" disabled={cable === "running" || !m.gaveUp} onClick={() => void test()}>Test the cables</button></div>
        <p class="mute">{m.gaveUp ? "The page has asked three times, and sends nothing more until you press the button." : "It answered before. The page asks it again every three seconds, and goes on by itself when it answers."}</p>
        {cable === "running" ? <p class="busy" role="status">Testing…</p> : cable && <p id="cable-result" class={cable.verdict === "loop" ? "bad" : cable.verdict === "one" ? "good" : ""} role="status">{cable.verdict === "one" ? "The message came back once: the cables are right in both directions. So the unit runs the original firmware, most likely."
          : cable.verdict === "loop" ? `The message came back ${cable.echoes} times: there is a MIDI loop. Look for THRU on the SR-18 together with a THRU in your interface or a program.`
          : "Nothing came back. With MIDI THRU off on the SR-18 that says nothing. With it on, a cable is missing or in the wrong socket."}</p>}
        <h2>Why it may be silent</h2>
        <Causes go={go} />
        <p class="mute">The cable test sends one message that no device acts on, and counts how often it comes back. The SR-18 sends it back while its MIDI THRU is on. <Tag of="cable.thru-test" /></p>
      </>)}
    </section>
  );
}
function Strange({ t, go }: View) {
  return <section id="strange"><h1>A firmware that this page doesn't know</h1><p>The unit answers, but not as V2.07: {t.m.firmware}. The page won't guess what that can do, reads nothing from it, and sends it nothing but the question who it is. If it answers with an error, switch it off and on.</p>
    <div class="row"><button class="main" id="ask-again" onClick={() => t.m.askAgain()}>Ask it again</button><button id="strange-firmware" onClick={() => go("firmware")}>Put V2.07 on it</button></div></section>;
}
/** Nothing of the page's may go to the unit just now. */
function Quiet({ t, go }: View) {
  const { m } = t, f = m.install, r = m.recovery;
  if (m.link.powerOn) return <PowerOn why={m.link.powerOn} />;
  return (
    <section id="quiet"><h1>The unit is kept quiet</h1><p>Nothing is sent to it: {m.link.hushed}.</p>
      <div class="row"><button class="main" id="quiet-show" onClick={() => go("firmware")}>Show the Firmware tab</button>
        {r.needsOff ? <button id="quiet-off" onClick={() => r.wasOff()}>It is off, or has been since</button> : f.canSayOff ? <button id="quiet-off" onClick={() => f.wasOff()}>It is off, or has been since</button>
          : !f.busy && !r.open && <button id="quiet-end" onClick={() => { f.ask(); f.begin(); }}>It is in normal use: ask it again</button>}</div></section>
  );
}
/** One line on the other tabs for each long job: what it is, how far, and where. */
function Jobs({ t, go, tab }: View & { tab: string }) {
  const { backup: b, drumsets: d, factory: f, restore: r, capture: c, stock: s } = t, step = d.step ?? f.step;
  useTasks(b, d, f, r, c, s);
  const line = (id: string, on: string, text: string, part?: string) => (on === tab ? null : <Notice id={id}>{text} <button class="small" onClick={() => go(on, part)}>Show it</button></Notice>);
  if (b.running) return line("job", "backup", `The sound ROM is being backed up: ${b.progress?.status.done ?? 0} of 32 banks, about ${b.left} left. Whatever else needs the unit waits.`, "rom-backup");
  if (step) return line("job", d.step ? "drumsets" : "backup", `${d.step ? "A Drum Set is being written" : f.bad ? "The factory sounds are being put back" : "The sound ROM is being compared"}${step.step === "sectors" ? `: ${step.k - 1} of ${step.of} sectors` : ""}. Leave the unit's power on.`, d.step ? "writing-it" : "factory");
  if (r.writing) return line("job", "backup", "Your patterns and songs are being written. Leave the unit's power on.", "usermem");
  if (c.listening) return tab === "backup" || tab === "firmware" || tab === "drumsets" ? null : line("job", "backup", "The page is listening for the unit's SEND OUT MIDI.", "usermem");
  return null;
}

export function Page({ t }: { t: Tasks }) {
  const { m } = t, { link } = m, f = m.install, r = m.recovery;
  useModel(m);
  useLive((again) => f.on(again), [f]);
  useLive((again) => r.on(again), [r]);
  const [tab, setTab] = useState("start"), [part, setPart] = useState<{ at: string } | null>(null), [kind, setKind] = useState((DEMOS[0] as (typeof DEMOS)[number]).id);
  const go = useCallback((to: string, at?: string) => { setTab(to); setPart(at ? { at } : null); }, []);
  const shellGo = useCallback((to: string) => go(to), [go]);
  useLayoutEffect(() => {
    if (!part && !location.hash.startsWith("#help-")) scrollTo(0, 0);
    if (part) document.getElementById(part.at)?.scrollIntoView?.({ block: "start" });
  }, [tab, part]);
  // Escape lets go of whatever is held, on every tab
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const st = m.keys?.state();
      if (e.key === "Escape" && st && (st.down.size || st.latched.size || st.pending)) m.keys?.releaseAll(LET_GO);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [m]);
  const mode = m.mode, on = mode !== "none", cant = noMidi(), why = link.holds ?? "", shut = !!cant || !!why, away = link.elsewhere || link.silent;
  const demo = (id?: string) => {
    if (!m.startDemo(id)) return;
    if (!m.stock) return go("panel");
    f.begin("on", true); // it answers nothing, as a real one: to where V2.07 is put on it
    go("firmware");
  };
  const mine = () => void m.connect().then((ok) => ok && go("panel"));
  const unit = mode === "demo" ? (m.demoNow?.name.split(":")[0] ?? "Demo unit") : "";
  const runs = m.linked ? `${productText(m.found) ?? "SR-18"} on ${m.firmware}` : mode === "demo" && m.stock ? "original firmware" : m.strange ? "a firmware that this page doesn't know" : "";
  const now = !on ? "no unit connected" : `${m.firmware ?? "no answer (original firmware?)"}${m.linked && m.found?.ok ? `, ${m.found.id.product}` : ""}${mode === "demo" ? ", demo unit" : ""}`;
  const report = (): Report => ({ repo: LINKS.repo, page: PAGE, firmware: now });
  const v: View = { t, go }, inUse = <button class="main" id="in-use" onClick={() => go("panel")}>In use now: show it</button>, writing = f.job.running || r.job.running, note = t.took.note;
  const panel = () =>
    !on ? <><h1>Panel</h1><p>This part needs a unit, or the demo unit.</p><div class="row"><button class="main" id="play-demo" disabled={!!why} title={why || undefined} onClick={() => demo()}>Start the demo unit</button><button id="play-mine" disabled={shut} title={why || undefined} onClick={mine}>Connect my SR-18</button></div></>
    : m.strange ? <Strange {...v} />
    : link.hushed && !link.elsewhere && link.ports?.link === "open" ? <Quiet {...v} />
    : away ? <Silent {...v} />
    : !m.linked ? <p class="busy" role="status">Asking the unit…</p>
    : <PanelTab {...v} />;
  return (
    <>
      <Shell name="SR-18 Librarian" lamp={m.linked ? "on" : on ? "wait" : "off"} busy={link.elsewhere ? null : m.session?.status.busy ?? null}
        status={`${unit ? link.words.replace("Demo unit", unit) : link.words}${runs ? ` · ${runs}` : ""}`}
        actions={on
          ? <><button id="let-go" disabled={!m.linked} title="Lets go of every key that is held from this page" onClick={() => void m.keys?.letGoOfEverything().catch(() => undefined)}>Let go</button><button id="disconnect" onClick={() => void m.disconnect().then((ok) => ok && go("start"))}>Disconnect</button></>
          : <><button id="hdr-demo" disabled={!!why} title={why || undefined} onClick={() => demo()}>Demo unit</button><button id="hdr-mine" disabled={shut} title={why || undefined} onClick={mine}>Connect…</button></>}
        tabs={TABS} tab={tab} go={shellGo} beside={tab === "panel"}
        notices={<>
          {link.message && <Notice id="message">{link.message}</Notice>}
          {(f.job.elsewhere || r.job.elsewhere) && <Notice alert id="other-tab"><b>Another tab of this page is writing to an SR-18.</b> Don't touch its power or its cable, and go on in that tab.</Notice>}
          {writing && tab !== "firmware" && <Notice id="busy-flash">{f.job.running ? "Installing" : "A sector is being put back"}. Don't touch the unit's power or cable, and leave this tab open. <button class="small" onClick={() => go("firmware")}>Show it</button></Notice>}
          {!f.practice && f.job.broke && tab !== "firmware" && <Notice alert id="hurt">An install on an SR-18 broke off on this computer, and hasn't been finished since: the unit may not start until it is. <button class="small" id="mend" onClick={() => { f.finish(); go("firmware"); }}>Finish it</button> <button class="small" id="mended" onClick={() => { t.took.forget(); void f.job.runs(); }}>It was finished since, some other way</button></Notice>}
          {r.needsOff && !(tab === "firmware" && r.open && r.mustGo) && <Notice alert id="recovery-broke"><b>A Recovery broke off.</b> Switch the unit off and wait ten seconds. Until then the page sends it nothing, since it still holds a part of the sector. <button class="small" id="recovery-was-off" onClick={() => r.wasOff()}>It is off, or has been since</button> <button class="small" onClick={() => go("firmware", "recovery")}>Show Recovery</button></Notice>}
          {!f.practice && f.job.unasked && f.job.state.is === "none" && tab !== "firmware" && <Notice id="unasked">Our last install on an SR-18 was sent to the end, but the unit hasn't been asked since. <button class="small" onClick={() => { f.ask(); if (on) (m.expect(), go("panel")); else mine(); }}>Ask it now</button> <button class="small" id="unasked-starts" onClick={() => { f.ask(); void f.job.runs(); }}>It starts as it should</button></Notice>}
          {note && mode === "unit" && m.linked && !f.practice && !f.busy && !f.job.broke && tab !== "firmware" && <Notice alert={note === "torn"} id="unchecked">{NOTES[note]} <button class="small" onClick={() => go("firmware", note === "unchecked" ? "look-again" : undefined)}>{note === "unchecked" ? "How to look" : "Show the Firmware tab"}</button> <button class="small" id="unchecked-ok" onClick={() => t.took.forget()}>It is all right</button></Notice>}
          {on && away && !link.powerOn && !["panel", "start", "firmware"].includes(tab) && <Notice id="trouble-away">{link.words}. <button class="small" onClick={() => go("panel")}>What to do</button></Notice>}
          <Jobs {...v} tab={tab} />
        </>}
        panel={!on || tab === "start" ? null : tab === "panel" ? <><Front m={m} />{m.linked ? <Words m={m} /> : <p class="caption">The panel wakes up when the unit answers.</p>}</>
          : <Strip words={m.linked ? <Brief t={t} /> : "The panel wakes up when the unit answers"} more={m.linked && <Transport m={m} />} show={() => go("panel")}><Picture /></Strip>}
        about={report} sources={{ firmware: `https://github.com/${LINKS.repo}/tree/main/firmware`, page: `https://github.com/${LINKS.repo}`, notes: LINKS.notes }}
        small={<>{PAGE}. An independent project, not made or endorsed by Alesis. None of Alesis' firmware or sounds come with this page, and your files stay in your browser.</>}>
        {isXr20(m.found) && !["start", "log", "help"].includes(tab) && <Xr20 found={m.found} />}
        {tab === "start" ? <Start name="SR-18 Librarian" lead="The Alesis SR-18 drum machine, worked from your browser." picture={on ? undefined : <div class="picture" inert aria-hidden="true"><Picture /></div>} cant={cant}
            text="Its panel live on the screen, its 32 MB of factory sounds backed up and browsed, and your own samples on its pads. It needs V2.07, a firmware that this page makes from Alesis' own 1.02 update. Free, and unofficial."
            demo={{ id: "demo", title: "Demo unit", text: "No hardware needed. A simulated SR-18: every part of the page works with it, and nothing goes to any MIDI port.", children: <>
              {mode === "demo" ? inUse : <button class={on ? "" : "main"} id="demo" disabled={!!why} title={why || undefined} onClick={() => demo((DEMOS[0] as (typeof DEMOS)[number]).id)}>{on ? "Start the demo unit instead" : "Start the demo unit"}</button>}
              <details class="more"><summary>Other demo units</summary><div class="row"><select id="demo-kinds" aria-label="Which demo unit" value={kind} disabled={!!why} onChange={(e) => setKind(e.currentTarget.value)}>{DEMOS.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select><button id="demo-this" disabled={!!why} onClick={() => demo(kind)}>Start this one</button></div></details></> }}
            cards={[{ id: "mine", title: "My SR-18 has V2.07", text: <>On a MIDI interface, with a cable each way. <Tag of="page.version-2" /></>, children: mode === "unit" ? inUse : <button class={on ? "" : "main"} id="mine" disabled={shut} title={why || undefined} onClick={mine}>{on ? "Connect it instead of the demo" : "Connect my SR-18"}</button> },
              { id: "stock", title: "My unit still has its original firmware", text: "What you need, what can go wrong, every step, and how to go back.", children: <button id="stock" onClick={() => { if (!on && !f.busy) f.begin("on", !!cant); go("firmware"); }}>Show me</button> }]}
            small={<>Not sure which firmware it has? Switch the SR-18 off, hold SYSTEM SETUP and switch it on. The screen shows VERSION: V1.02 is the original, V2.07 is ours.</>} />
          : tab === "panel" ? panel() : tab === "sounds" ? <Sounds {...v} /> : tab === "drumsets" ? <DrumSets {...v} /> : tab === "backup" ? <Backup {...v} />
          : tab === "firmware" ? <Firmware {...v} report={report} />
          : tab === "log" ? <><h1>MIDI log</h1><LogView log={m.log} what="the unit's screen, lights and run flag" about={() => `${PAGE}; ${now}`} report={report} /></>
          : <Help {...v} page={PAGE} report={report} />}
      </Shell>
      <Question asking={t.asking} />
    </>
  );
}
function Brief({ t }: Pick<View, "t">) {
  useModel(t.m, "face");
  return <>{brief(t.m)}</>;
}
