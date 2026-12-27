/** Each layer's MIDI channel, under SYSTEM SETUP's own words (page 1, MIDI CH). Read once the unit answers; changed on the unit only when its owner picks
 *  a value, then read back. The page never saves the unit's setup. */
import { useEffect, useState } from "preact/hooks";
import { CHANNEL_MAX, LAYERS, type Layer } from "../core/monitor";
import { CHANGES_IN_A_ROW, type Channels, LAYER_NAMES, changesLeft, channelWords, readChannels, setChannel, unitWasOff } from "../jobs/channels";
import { errorText } from "../unit";
import { Line, Tag, type View, whyNot } from "./bits";

export function LayerChannels({ t }: Pick<View, "t">) {
  const { m } = t, { unit } = m, why = whyNot(m), ready = !why && !!m.face;
  const [now, setNow] = useState<Partial<Channels>>({}), [busy, setBusy] = useState(""), [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  // the unit counts changes on past this page's life, so the page keeps the count under the port's name
  const port = m.mode === "demo" ? (m.demoNow?.name ?? "Demo unit") : (m.link.ports?.port.name ?? "");
  const read = async () => {
    if (!unit || busy) return;
    setBusy("reading");
    try {
      setNow(await readChannels(unit));
      setSaid(null);
    } catch (e) {
      setSaid({ text: `The channels couldn't be read: ${errorText(e)}`, bad: true });
    }
    setBusy("");
  };
  useEffect(() => {
    setNow({});
    if (ready) void read();
  }, [unit, ready]);
  const left = unit ? changesLeft(unit, port) : 0;
  const pick = async (l: Layer, ch: number) => {
    if (!unit || busy || !ready || now[l] === undefined || left <= 0) return;
    setBusy(l);
    setSaid(null);
    try {
      const got = await setChannel(unit, port, l, ch);
      setNow((v) => ({ ...v, [l]: got }));
      setSaid(got === ch ? { text: `The unit reports ${LAYER_NAMES[l]} on ${channelWords(got)}.`, bad: false } : { text: `Asked for ${channelWords(ch)}, but the unit reports ${LAYER_NAMES[l]} on ${channelWords(got)}.`, bad: true });
    } catch (e) {
      const text = `${LAYER_NAMES[l]}: ${errorText(e)}`;
      // the change may have landed all the same: what does the unit say?
      setNow(await readChannels(unit).catch(() => ({})));
      setSaid({ text, bad: true });
    }
    setBusy("");
  };
  /** The unit's own count is over with its power; this connection's ends with it. */
  const again = async () => {
    const demo = m.demoNow;
    unitWasOff(port);
    if (demo) m.startDemo(demo.kind.id);
    else if (await m.disconnect()) await m.connect();
  };
  return (
    <section class="card" id="channels" aria-labelledby="channels-name">
      <h2 id="channels-name">MIDI channels <Tag of="setup.layer-channel" /></h2>
      <div class="row">
        {(Object.keys(LAYERS) as Layer[]).map((l) => {
          const v = now[l];
          return (
            <label class="pick" key={l}>{LAYER_NAMES[l]}
              <select id={`channel-${l}`} aria-label={`${LAYER_NAMES[l]} MIDI channel`} value={v === undefined ? "" : String(v)} disabled={!ready || !!busy || v === undefined || left <= 0} onChange={(e) => {
                const ch = Number(e.currentTarget.value);
                e.currentTarget.value = String(v); // the unit's value until the unit reports another
                void pick(l, ch);
              }}>
                {v === undefined && <option value="">{busy ? "…" : "?"}</option>}
                {v !== undefined && !(v >= 0 && v <= CHANNEL_MAX) && <option value={String(v)}>{channelWords(v)}</option>}
                {Array.from({ length: CHANNEL_MAX + 1 }, (_, ch) => <option key={ch} value={String(ch)}>{channelWords(ch)}</option>)}
              </select>
            </label>
          );
        })}
        <button class="small" id="channels-read" disabled={!ready || !!busy} onClick={() => void read()}>Read again</button>
      </div>
      <p class="mute">What the SR-18 shows under SYSTEM SETUP, page 1, MIDI CH. A choice counts on the unit at once. The page doesn't save the unit's setup, so it goes back to the saved channel when the unit is switched off. <Tag of="setup.layer-channel-power-off" />{left > 0 && left < CHANGES_IN_A_ROW && ` ${left} more change${left === 1 ? "" : "s"} until the unit has to be switched off once.`}</p>
      {ready && left <= 0 && <div class="warn" id="channels-full"><p>The page has made {CHANGES_IN_A_ROW} changes in a row to the unit's memory, and makes no more before the unit was switched off: a later job needs room for its first step. Switching it off also brings the saved channels back.</p>
        <button id="channels-off" onClick={() => void again()}>I have switched it off and on</button></div>}
      <Line said={said} id="channels-said" />
    </section>
  );
}
