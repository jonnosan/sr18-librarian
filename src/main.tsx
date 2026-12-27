/** The page begins here: its model, what goes on in it, and its drawing; and what must happen when the tab is hidden or closed. */
import { render } from "preact";
import "jtx-panel-kit/style/base.css";
import "jtx-panel-kit/style/panel.css";
import { Page } from "./app";
import { Model } from "./model";
import { Tasks } from "./tasks";
import "./style.css";

const model = new Model(), title = document.title;
addEventListener("pagehide", () => model.stop());
// a hidden tab says in its title that something still runs
const named = () => void (document.title = document.hidden && model.link.holds ? "Still running: keep this tab open" : title);
document.addEventListener("visibilitychange", named);
model.on("state", named);
render(<Page t={new Tasks(model)} />, document.getElementById("app") as HTMLElement);
