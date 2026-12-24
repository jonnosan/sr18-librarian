// @vitest-environment happy-dom
/**
 * The connection's watch and the status line against the Demo units:
 * - a silent unit gets nothing but pings by itself; the cable test goes out only when Test the cable is pressed;
 * - a unit that stops answering is said to, pinged gently (nothing else), and taken up again by itself on the same
 *   port, the Panel's Live back on;
 * - the build is in the status line in words; an answer not in the table of known builds is an unknown build, and
 *   the page doesn't guess (no product peek, the Panel not offered);
 * - after going back to stock, the status line no longer says V2.07.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App, headerText } from "../src/ui/App";
import { buildOf, demoConnection, resetDemos } from "../src/ui/connection";
import { forgetStockFile } from "../src/ui/FirmwareView";
import { MemoryStores } from "../src/rom/dumpstore";
import { PING, parse } from "../src/core/wire";
import { enterDemo, openTab } from "./helpers";
import { acceptRisks } from "./fw-helpers";

let root: HTMLElement;

function mount(props: { watchMs?: number; retryMs?: number } = {}) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={new MemoryStores()} demoSpeed={100000} {...props} />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
  forgetStockFile();
  resetDemos();
});

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function button(text: string, within: ParentNode = root): HTMLButtonElement {
  const b = [...within.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}
const header = () => root.querySelector("header .status")?.textContent ?? "";
const statusLine = () => root.querySelector("header .statusline")?.textContent ?? "";
const main = () => root.querySelector("main") as HTMLElement;

/** Everything the page sends Demo unit `id` from now on, as each message's monitor op (or "other"). */
function recordSent(id: string): (number | "other")[] {
  const ops: (number | "other")[] = [];
  demoConnection(id).sim!.onSent((m) => ops.push(parse(m)?.op ?? "other"));
  return ops;
}

describe("nothing but pings until our firmware has answered", () => {
  it("a silent unit: pings only, the cable test a button that sends it once when pressed", async () => {
    const sent = recordSent("demo-stock");
    mount();
    await enterDemo(root, "demo-stock");
    await until(() => root.textContent!.includes("tried 3 times"));
    await pause(900);
    expect(sent.length).toBe(3);
    expect(sent.every((op) => op === PING)).toBe(true);
    expect(root.textContent).not.toContain("Cable test");
    expect(root.textContent).toContain("Sent only when you press this");
    button("Test the cable").click();
    await until(() => root.textContent!.includes("No echo"));
    expect(sent.slice(3)).toEqual(["other"]);
    expect(button("Test the cable again").disabled).toBe(false);
  }, 10000);
});

describe("a unit that stops answering", () => {
  it("is said to, gets pings only, and is taken up again by itself on the same port, the Panel live again", async () => {
    const sent = recordSent("demo-v207");
    mount({ watchMs: 300, retryMs: 300 });
    await enterDemo(root);
    expect(header()).toBe("SR-18 on V2.07 ✓");
    const live = () => (main().querySelector(".remote-head input[type=checkbox]") as HTMLInputElement).checked;
    await until(() => root.textContent!.includes("connected · screen live"));
    const sim = demoConnection("demo-v207").sim!;
    sim.wedged = "the test pulled the cable";
    await until(() => header().includes("stopped answering"));
    expect(statusLine()).toContain("Demo unit A, simulated in this page");
    await until(() => !live());
    const at = sent.length;
    await pause(2000);
    const since = sent.slice(at);
    expect(since.length).toBeGreaterThan(1); // it keeps trying
    expect(since.every((op) => op === PING)).toBe(true);
    sim.wedged = null;
    await until(() => header() === "SR-18 on V2.07 ✓");
    await until(() => live());
    await until(() => root.textContent!.includes("connected · screen live"));
    expect(statusLine()).toContain("Demo unit A, simulated in this page");
  }, 20000);

  it("the Backup tab too: the status line says so wherever the page is", async () => {
    mount({ watchMs: 300, retryMs: 300 });
    await enterDemo(root);
    await openTab(root, "Help");
    demoConnection("demo-v207").sim!.wedged = "off";
    await until(() => header().includes("stopped answering"));
    demoConnection("demo-v207").sim!.wedged = null;
    await until(() => header() === "SR-18 on V2.07 ✓");
  }, 15000);
});

describe("the build, in words, from a table", () => {
  it("V2.07's answer: named in the status line", async () => {
    mount();
    await enterDemo(root);
    expect(root.querySelector("header .build")!.textContent).toBe("firmware V2.07 (monitor version 1, signature 77)");
    expect(buildOf({ ver: 1, sig: 77 })?.name).toBe("V2.07");
  });

  it("an answer not in the table: an unknown build, no peek, the Panel and Backup not offered; Firmware still is", async () => {
    resetDemos();
    demoConnection("demo-v207").sim!.pingPayload = [2, 80];
    const sent = recordSent("demo-v207");
    mount();
    await enterDemo(root);
    expect(header()).toBe("answers, but on an unknown build");
    expect(header()).not.toContain("V2.07");
    expect(root.querySelector("header .build")!.textContent).toContain("a firmware build this page doesn't know (monitor version 2, signature 80)");
    expect(sent.length).toBeGreaterThan(0);
    expect(sent).toEqual(sent.map(() => PING)); // no product peek, no key put back
    expect(main().textContent).toContain("doesn't guess what it can do");
    expect(main().querySelector(".remote-head")).toBeNull();
    await openTab(root, "Backup & restore");
    expect(root.textContent).not.toContain("Start the backup");
    expect(main().textContent).toContain("won't read the panel");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    // going back to stock: the sound-ROM check sends an unknown build nothing but its pings (no stub, no peek)
    button("Demo: use the Demo unit's made-up stock file").click();
    ([...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement).click();
    await pause(20);
    button("Skip: nothing to keep").click(); // step 0 comes before the check
    await pause(20);
    sent.length = 0;
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("as an unknown build (monitor 2,80)"));
    expect(sent).toEqual(sent.map(() => PING));
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    expect(buildOf({ ver: 2, sig: 80 })).toBeNull();
    expect(headerText({ state: "ok", ver: 1, sig: 78 }, null, true)).toBe("answers, but on an unknown build");
  }, 10000);
});

describe("after going back to stock", () => {
  it("the status line no longer says V2.07 once stock 1.02 is sent", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    ([...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement).click();
    await pause(20);
    await acceptRisks(root);
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("the sound ROM is factory"));
    await until(() => !button("Send stock 1.02", main()).disabled);
    button("Send stock 1.02", main()).click();
    await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: switch off, hold REC")));
    button("Demo: switch off, hold REC").click();
    await until(() => root.textContent!.includes("Demo unit's screen: Download Ready"));
    expect(header()).not.toContain("V2.07");
    (main().querySelector("input[aria-label=\"The SR-18's screen says Download Ready\"]") as HTMLInputElement).click();
    await until(() => !button("send stock 1.02").disabled);
    button("send stock 1.02").click();
    await until(() => root.textContent!.includes("Sent stock 1.02"));
    expect(header()).not.toContain("V2.07");
    // nothing is sent by itself after the send: the unit may still be in the boot loader
    await pause(300);
    expect(header()).toBe("not checked since the Firmware step: switch it off and on, then Check unit");
    expect(statusLine()).not.toContain("V2.07");
  }, 30000);

  it("while a Firmware step holds the unit, the header says so, not the last check", () => {
    const ok = { state: "ok" as const, ver: 1, sig: 77 };
    expect(headerText(ok, null, true, false, "firmware")).not.toContain("V2.07");
    expect(headerText(ok, null, true, false, "firmware-ended")).toBe("not checked since the Firmware step: switch it off and on, then Check unit");
    expect(headerText(ok, null, true, false, "lost")).toContain("stopped answering");
  });
});

describe("while the page listens for SEND OUT MIDI", () => {
  it("nothing reads the unit (the strip's polling waits), and it starts again after", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("0. Save your patterns, songs and Drum Sets"));
    const sent = recordSent("demo-v207");
    await pause(600);
    expect(sent.length).toBeGreaterThan(0); // the strip reads the unit on this tab
    button("Save them now").click();
    await until(() => root.textContent!.includes("SEND OUT MIDI?"));
    await pause(100);
    sent.length = 0;
    await pause(1200);
    expect(sent).toEqual([]);
    button("Stop listening").click();
    await pause(1200);
    expect(sent.length).toBeGreaterThan(0);
  }, 20000);
});

