/**
 * The page's workbench while its views are being built on src/model.ts: connecting, the panel's text, one key, the log.
 * The page itself is the kit's app/panel with the SR-18's own views.
 */
import { render } from "preact";
import { useLive } from "jtx-panel-kit/app/live";
import { Trouble } from "jtx-panel-kit/app/Trouble";
import { noMidi } from "jtx-panel-kit/core/link";
import { LogView } from "jtx-panel-kit/view/LogView";
import "jtx-panel-kit/style/base.css";
import { Model } from "./model";
import { KEYS } from "./write/stub";

declare const __BUILD__: string;
const model = new Model();
addEventListener("pagehide", () => model.stop());

function Bench() {
  useLive((again) => model.on("state", again), []);
  useLive((again) => model.on("face", again), []);
  const none = model.mode === "none";
  return (
    <main class="page">
      <h1 class="name">SR-18</h1>
      <p id="status">{model.link.words}{model.firmware ? ` · ${model.firmware}` : ""}</p>
      {model.link.message && <p role="status">{model.link.message}</p>}
      <div class="row">
        <button id="demo" onClick={() => model.startDemo()}>Demo unit</button>
        <button id="mine" disabled={!!noMidi()} onClick={() => void model.connect()}>Connect my SR-18</button>
        <button id="disconnect" disabled={none} onClick={() => void model.disconnect()}>Disconnect</button>
        <button id="play" disabled={!model.linked} onClick={() => model.keys?.press(KEYS.PLAY as number)}>PLAY</button>
      </div>
      <Trouble link={model.link} causes={<p>Stock firmware answers nothing; else look at the cables and the ports.</p>} />
      <pre id="face">{model.face?.screen ?? ""}</pre>
      <LogView log={model.log} about={() => __BUILD__} />
    </main>
  );
}
render(<Bench />, document.getElementById("app") as HTMLElement);
