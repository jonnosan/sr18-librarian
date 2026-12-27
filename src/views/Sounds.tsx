/** The Sounds tab: the factory samples, sounds and kits, from a ROM backup in this browser or, slowly, from the unit. */
import { useState } from "preact/hooks";
import { type Sample, seconds } from "../rom/soundrom";
import type { List } from "../tasks/library";
import { LinkTo, Playing, type View, Waits, useTasks, whyNot } from "./bits";

/** The kinds of kit as the unit's pad banks name them (the firmware's tables are drum, aux and bass). */
const KIND: Record<string, string> = { drum: "DRUM", aux: "PERC", bass: "BASS" };
/** "drum:Rock 1" in its two parts. */
const kitOf = (k: string): [name: string, kind: string] => { const i = k.indexOf(":"); return i < 0 ? [k, ""] : [k.slice(i + 1), KIND[k.slice(0, i)] ?? k.slice(0, i)]; };
const has = (filter: string, ...cols: (string | number | null)[]) => !filter || cols.some((c) => String(c ?? "").toLowerCase().includes(filter.toLowerCase()));
const length = (s: Sample) => { const x = seconds(s); return x === null ? "" : `${x.toFixed(2)} s`; };
const SHOW = 200;

export function Sounds({ t, go }: View) {
  const s = t.sounds, { m, files } = t, l = s.library;
  useTasks(s, files);
  const [chosen, setChosen] = useState(""), from = files.labels.includes(chosen) ? chosen : files.labels.includes(m.label) ? m.label : (files.labels[0] ?? "");
  const hear = (id: string | undefined, name: string) => <button class="small" aria-label={`Listen to ${name}`} title={s.sounding === id ? "Playing: press for the start again" : "Listen"} aria-pressed={!!id && s.sounding === id} disabled={!id || !!s.busy} onClick={() => void s.hear(id)}>{!!id && s.sounding === id ? "■" : "▶"}</button>;
  const said = <>
    {s.busy && <p class="busy" id="sounds-busy" role="status">{s.busy} {s.live && <button class="small" id="sounds-stop" onClick={() => s.stop()}>Stop</button>}</p>}
    {s.why && <p class="bad" id="sounds-why" role="alert">{s.why}</p>}
    {s.playing && <Playing t={t} what="Not read." />}
  </>;
  if (!l) return (
    <>
      <h1>Sounds</h1>
      <p>The unit's built-in sounds: listen to them, see which kits use them, and save them as WAV files. A sound is what a pad plays. It is made of one or more samples (recordings).</p>
      {files.labels.length > 0 ? (
        <div class="row">
          <label class="pick">ROM backup <select id="sounds-from" value={from} onChange={(e) => setChosen(e.currentTarget.value)}>{files.labels.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
          <button class="main" id="sounds-open" disabled={!!s.busy || !from} onClick={() => void s.open(from)}>Open the lists</button>
        </div>
      ) : <p id="sounds-none">There is no ROM backup in this browser yet. Make or import one in <LinkTo onClick={() => go("backup")}>Backup &amp; restore</LinkTo>.</p>}
      <h2>From the unit itself</h2>
      <p>Without a backup. {m.mode === "demo" ? "The demo unit answers at once." : "It is slow: several minutes for the lists, and then about a minute for 100 KB of a sample."}</p>
      <button id="sounds-read" disabled={!!s.busy || !!whyNot(m)} onClick={() => void s.read()}>Read the lists from the unit</button>
      <Waits m={m} />
      {said}
    </>
  );
  const f = s.filter;
  const rows = {
    sounds: l.sounds.filter((x) => has(f, x.name, ...x.sampleIds, ...(l.inKits.get(x.name) ?? []))),
    samples: l.samples.filter((x) => has(f, x.id, ...(l.users.get(x.id) ?? []))),
    kits: [...l.kits].filter(([k, v]) => has(f, k, ...v)),
  };
  const count = { sounds: l.sounds.length, samples: l.samples.length, kits: l.kits.size }, most = s.all ? Infinity : SHOW;
  return (
    <>
      <h1>Sounds</h1>
      <p class="mute">From {s.source}. <LinkTo id="sounds-close" onClick={() => s.close()}>Close</LinkTo></p>
      <div class="row" role="group" aria-label="Which list">
        {(["sounds", "samples", "kits"] as List[]).map((x) => <button key={x} id={`list-${x}`} aria-pressed={s.list === x} onClick={() => s.set({ list: x, all: false })}>{x[0]?.toUpperCase()}{x.slice(1)} {count[x]}</button>)}
        <label class="pick inline">Find <input id="sounds-filter" type="text" value={f} placeholder="kik" onInput={(e) => s.set({ filter: e.currentTarget.value })} /></label>
        <button class="small" id="sounds-table" disabled={!!s.busy} onClick={() => void s.table()}>Save as a table (.tsv)</button>
      </div>
      {said}
      <div class="scroll">
        {s.list === "sounds" && <table><thead><tr><th><span class="hide">Listen</span></th><th>Sound</th><th>In kits</th><th>Samples</th></tr></thead><tbody>
          {rows.sounds.slice(0, most).map((x) => <tr key={x.index}>
            <td class="acts">{hear(x.sampleIds[0], x.name)} <button class="small" disabled={!x.sampleIds.length || !!s.busy} title={x.sampleIds.length > 1 ? "Its samples as WAVs, in one .tar" : "Its sample as a WAV"} onClick={() => void s.wavs(x)}>{x.sampleIds.length > 1 ? "WAVs" : "WAV"}</button></td>
            <td><b>{x.name}</b></td><td>{(l.inKits.get(x.name) ?? []).map((k) => { const [name, kind] = kitOf(k); return kind ? `${name} (${kind})` : name; }).join(", ") || <span class="mute">none</span>}</td><td><code>{x.sampleIds.join(", ")}</code></td></tr>)}
        </tbody></table>}
        {s.list === "samples" && <table><thead><tr><th><span class="hide">Listen</span></th><th>Sample</th><th>Bytes</th><th>Rate</th><th>Channels</th><th>Length</th><th>Loop</th><th>Used by</th></tr></thead><tbody>
          {rows.samples.slice(0, most).map((x) => <tr key={x.id}>
            <td class="acts">{hear(x.id, x.id)} <button class="small" disabled={!!s.busy} onClick={() => void s.wav(x)}>WAV</button></td>
            <td><code>{x.id}</code></td><td>{x.length.toLocaleString("en")}</td><td>{x.rate} Hz</td><td>{x.channels === 1 ? "mono" : x.channels === 2 ? "stereo" : x.channels}</td><td>{length(x)}</td><td>{x.loop === null ? "no" : `from ${x.loop}`}</td><td>{(l.users.get(x.id) ?? []).join(", ") || <span class="mute">none</span>}</td></tr>)}
        </tbody></table>}
        {s.list === "kits" && <table><thead><tr><th>Kit</th><th>Pads</th><th>Sounds</th></tr></thead><tbody>
          {rows.kits.slice(0, most).map(([k, v]) => { const [name, kind] = kitOf(k); return <tr key={k}><td><b>{name}</b></td><td>{kind}</td><td>{v.join(", ")}</td></tr>; })}
        </tbody></table>}
      </div>
      {rows[s.list].length === 0 && <p>Nothing has “{f}” in it.</p>}
      {rows[s.list].length > most && <p>Showing {SHOW} of {rows[s.list].length}. <LinkTo id="sounds-all" onClick={() => s.set({ all: true })}>Show all</LinkTo></p>}
    </>
  );
}
