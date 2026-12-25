// @vitest-environment happy-dom
/**
 * The MIDI log page (both directions with their meaning, the Remote panel's reads folded into one counting line,
 * Every message, Pause, Clear, Copy as text with the page's version, the firmware and the browser at the top and no
 * port names), and Help (every section, reachable with no unit chosen and no MIDI, the credits and privacy).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { resetDemos } from "../src/ui/connection";
import { MemoryStores } from "../src/rom/dumpstore";
import { midiLog } from "../src/core/midilog";
import { CREDITS, HELP_LINKS } from "../src/ui/HelpView";
import { enterDemo, openTab } from "./helpers";

let root: HTMLElement;

function mount() {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={new MemoryStores()} />, root);
}

beforeEach(() => {
  resetDemos();
  midiLog.clear();
  midiLog.setPaused(false);
});
afterEach(() => {
  render(null, root);
  root.remove();
  delete (navigator as any).requestMIDIAccess;
  delete (navigator as any).clipboard;
  resetDemos();
});

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = () => root.textContent!;
function button(t: string, exact = false): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => (exact ? x.textContent === t : x.textContent?.includes(t)));
  if (!b) throw new Error(`no button "${t}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}
const lines = () => [...root.querySelectorAll(".mlog-line")].map((l) => l.textContent!);

describe("the MIDI log", () => {
  it("shows both ways with their meaning; the panel's reads fold into one counting line; Every message shows each", async () => {
    mount();
    await enterDemo(root);
    button("Check unit").click();
    await until(() => text().includes("V2.07 ✓"));
    await openTab(root, "MIDI log");
    await until(() => lines().some((l) => l.includes("ping reply: V2.07 monitor")));
    expect(lines()[0]).toMatch(/^\d\d:\d\d:\d\d\.\d{3}→ping \(is V2\.07 there\?\)f0 00 00 0e 2d 08 00 f7$/);
    expect(lines().some((l) => l.includes("peek reply: the product byte is 0 (SR-18)"))).toBe(true);
    // the Remote panel's reads, while another view is shown: one counting line
    await openTab(root, "Panel");
    await until(() => !!root.querySelector(".lcd")?.textContent?.includes("Rock 1"));
    await sleep(1500);
    await openTab(root, "MIDI log");
    await until(() => text().includes("the Panel's screen, lights and run-flag reads:"));
    const folded = lines().find((l) => l.includes("the Panel's screen, lights and run-flag reads:"))!;
    const n = Number(/reads: (\d+) messages/.exec(folded)![1]);
    expect(n).toBeGreaterThanOrEqual(8);
    expect(folded).toMatch(/\(\d+ out, \d+ in\)/);
    const every = root.querySelector(".mlog-bar input[type=checkbox]") as HTMLInputElement;
    every.click();
    await until(() => lines().filter((l) => l.includes(`peek reply: the screen's indicators and text "Rock 1`)).length >= 2);
    expect(lines().length).toBeGreaterThan(n);
  });

  it("Pause, Clear, and Copy as text with its header and no port names", async () => {
    mount();
    await enterDemo(root);
    button("Check unit").click();
    await until(() => text().includes("V2.07 ✓"));
    let copied = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void (copied = t) } });
    await openTab(root, "MIDI log");
    await until(() => lines().length >= 2);
    button("Copy as text").click();
    await until(() => text().includes("Copied "));
    const head = copied.split("\n");
    expect(head[0]).toMatch(/^SR-18 Librarian \S+.* · MIDI log$/);
    expect(head[1]).toBe("Firmware: Demo unit, V2.07 monitor (1,77) · Alesis SR-18");
    expect(head[2]).toBe(`Browser: ${navigator.userAgent}`);
    expect(head[3]).toMatch(/^Copied: \d{4}-/);
    expect(copied).toContain("ping (is V2.07 there?)");
    expect(copied).not.toContain("Demo unit A"); // no port or unit names beyond the kind
    expect(root.querySelector(".mlog a[download]")).toBeNull(); // no download (Jonno): Copy only
    expect([...root.querySelectorAll(".mlog button")].map((b) => b.textContent)).toEqual(["Pause", "Clear", "Copy as text"]);
    const bug = decodeURIComponent(root.querySelector(".mlog a.report")!.getAttribute("href")!);
    expect(bug).toContain("https://github.com/jonnosan/sr18-librarian/issues/new?body=");
    expect(bug).toContain("Firmware: Demo unit, V2.07 monitor (1,77) · Alesis SR-18\nBrowser: ");
    expect(root.querySelector("footer a.report")!.textContent).toBe("Report a bug");
    button("Pause", true).click();
    await until(() => text().includes("Paused: new messages are not logged"));
    button("Check unit").click();
    await until(() => text().includes("V2.07 ✓"));
    await sleep(100);
    await openTab(root, "MIDI log");
    await until(() => text().includes("went by so far"));
    button("Resume").click();
    button("Clear").click();
    await until(() => text().includes("Nothing yet."));
  });

  it("no clipboard: the text is shown to copy by hand", async () => {
    mount();
    await enterDemo(root);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => Promise.reject(new Error("denied")) } });
    await openTab(root, "MIDI log");
    await until(() => !!root.querySelector(".mlog"));
    button("Copy as text").click();
    await until(() => !!root.querySelector("textarea.mlog-copy"));
    expect((root.querySelector("textarea.mlog-copy") as HTMLTextAreaElement).value).toContain("SR-18 Librarian");
  });
});

describe("Help", () => {
  it("opens with no unit and no MIDI, with every section, the credits and privacy", async () => {
    let asked = 0;
    (navigator as any).requestMIDIAccess = () => {
      asked++;
      return new Promise(() => undefined);
    };
    mount();
    await until(() => !!root.querySelector(".start"));
    ([...root.querySelectorAll(".start button")].find((b) => b.textContent === "Help") as HTMLButtonElement).click();
    await until(() => !!root.querySelector(".help"));
    const heads = [...root.querySelectorAll(".help h3")].map((h) => h.textContent);
    expect(heads).toEqual(["Start", "Controls", "What V2.07 adds", "Firmware", "Limits", "Tried on a unit", "Nothing happens?", "More", "Credits", "Privacy"]);
    const t = root.querySelector(".help")!.textContent!;
    for (const s of [
      "Try the demo unit",
      "SR-18's MIDI OUT to the interface's IN",
      "Chrome or Edge",
      "Firefox untested",
      "hold SYSTEM SETUP and switch it on",
      "Go back to stock 1.02",
      "Recovery:",
      "The unit runs stock firmware",
      "Another program has the port",
      "The unit is playing",
      "Made by Jonno Downes.",
      "Report a bug",
      "Not made or endorsed by Alesis or Akai.",
      "trademarks of their owners",
      "MIT licence",
      "The page sends nothing anywhere (Report a bug opens GitHub",
      "factory-sound backup (32 MB)",
    ]) {
      expect(t, s).toContain(s);
    }
    // causes most likely first
    expect(t.indexOf("The unit runs stock firmware")).toBeLessThan(t.indexOf("A cable, or the wrong way round"));
    expect(t.indexOf("A cable")).toBeLessThan(t.indexOf("The wrong MIDI port"));
    expect(t.indexOf("The wrong MIDI port")).toBeLessThan(t.indexOf("Another program has the port"));
    expect(t.indexOf("Another program")).toBeLessThan(t.indexOf("The unit is playing"));
    for (const c of CREDITS) expect(t).toContain(`${c.name}${c.licence}`);
    const hrefs = [...root.querySelectorAll(".help a")].map((a) => a.getAttribute("href"));
    for (const h of [HELP_LINKS.firmware, HELP_LINKS.findings, HELP_LINKS.jtxRemote, HELP_LINKS.source, HELP_LINKS.preact, HELP_LINKS.licence]) expect(hrefs).toContain(h);
    expect(asked).toBe(0); // Help asks for nothing
    // and it leads to the Demo unit
    button("Try the Demo unit now").click();
    await until(() => text().includes("Demo unit A, simulated in this page"));
  });
});
