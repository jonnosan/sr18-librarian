// @vitest-environment happy-dom
/**
 * The F1 page against the Demo units: no Web MIDI in this test browser, so the page shows the stop message and
 * the Demo units still work. Real time passes (the Demo unit waits in real time), so the silent cases take ~1.5 s.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App, whereOf } from "../src/ui/App";
import { isXr20 } from "../src/ui/product";
import { productOf } from "../src/core/monitor";
import { enterDemo, openTab, tab } from "./helpers";

let root: HTMLElement;

function mount() {
  root = document.createElement("div");
  document.body.append(root);
  render(<App />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
});

const tick = () => new Promise((r) => setTimeout(r, 0));

async function until(cond: () => boolean, ms = 5000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function button(text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

describe("F1 page with the Demo units", () => {
  it("without Web MIDI: the start screen, the demo way first, the stop message", async () => {
    mount();
    await tick();
    expect(root.textContent).toContain("can't talk MIDI");
    const ways = [...root.querySelectorAll(".way h2")].map((h) => h.textContent);
    expect(ways).toEqual(["No unit here", "Your SR-18 with V2.07", "Still on stock firmware"]);
    expect(button("Connect").disabled).toBe(true);
    expect(root.querySelector("nav.tabs-bar")).toBeNull();
    expect(root.textContent).toContain("built on jtx-remote");
  });

  it("the demo way in: Demo unit A checked by itself, the Panel tab, the status line", async () => {
    mount();
    await enterDemo(root);
    expect(location.hash).toBe("#panel");
    expect(root.querySelector("header .status")!.textContent).toBe("SR-18 on V2.07 ✓");
    expect(root.querySelector('[title="monitor 1,77"]')).not.toBeNull();
    expect(root.querySelector("header .statusline")!.textContent).toContain("Demo unit A, simulated in this page");
    expect(tab(root, "Panel").getAttribute("aria-current")).toBe("page");
    expect([...root.querySelectorAll("nav.tabs-bar button")].map((b) => b.textContent)).toEqual([
      "Panel", "Sounds", "Drum Sets", "Backup & restore", "Firmware", "MIDI log", "Help",
    ]);
    expect(root.textContent).not.toContain("1 Check");
  });

  it("V2.07 on an SR-18: the product is shown, no XR20 note", async () => {
    mount();
    await enterDemo(root);
    expect(root.textContent).toContain("Alesis SR-18");
    expect(root.querySelector('[title="product byte 0; the reply carried the SR-18 header"]')).not.toBeNull();
    expect(root.textContent).not.toContain("Akai XR20:");
  });

  it("an Akai XR20: detected, labelled untested, every tab still offered", async () => {
    mount();
    await enterDemo(root, "demo-xr20");
    expect(root.querySelector('[title="monitor 1,77"]')).not.toBeNull();
    expect(root.querySelector('[title="product byte 1; the reply carried the XR20 header"]')).not.toBeNull();
    expect(root.querySelector("header .status")!.textContent).toBe("XR20 on V2.07 ✓");
    expect(root.querySelector("header .status")!.getAttribute("title")).toContain("Akai XR20");
    expect(root.querySelector("main .note.xr20")!.textContent).toContain("Akai XR20: untested Every step works on it");
    expect(root.textContent).not.toContain("Refused");
    for (const t of ["Sounds", "Drum Sets", "Backup & restore", "Firmware"]) expect(tab(root, t).disabled).toBe(false);
    // another unit forgets it
    await enterDemo(root, "demo-v207");
    await until(() => root.querySelector("header .status")?.textContent === "SR-18 on V2.07 ✓"); // the new unit's own check
    expect(root.querySelector("main .note.xr20")).toBeNull();
  });

  it("the URL hash names the tab: a tab sets it, a hash change (back, reload) shows its tab, the title goes back to the start", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    expect(location.hash).toBe("#backup");
    expect(root.textContent).toContain("ROM backup");
    location.hash = "firmware";
    window.dispatchEvent(new Event("hashchange"));
    await until(() => tab(root, "Firmware").getAttribute("aria-current") === "page");
    expect(root.textContent).toContain("Your stock update file");
    button("SR-18 Librarian").click();
    await until(() => !!root.querySelector(".start"));
    expect(location.hash).toBe("");
    // a reload on a tab opens that tab
    render(null, root);
    location.hash = "help";
    render(<App />, root);
    await tick();
    expect(tab(root, "Help").getAttribute("aria-current")).toBe("page");
  });

  it("a place inside a tab (Help's contents: #help-credits) stays on that tab, also on a reload", async () => {
    expect(whereOf("#help-credits")).toBe("help");
    expect(whereOf("#firmware")).toBe("firmware");
    expect(whereOf("#helpless")).toBe("start");
    mount();
    await enterDemo(root);
    await openTab(root, "Help");
    const credits = [...root.querySelectorAll(".help-toc a")].find((a) => a.textContent === "Credits") as HTMLAnchorElement;
    expect(credits.getAttribute("href")).toBe("#help-credits");
    location.hash = "help-credits"; // what the link does
    window.dispatchEvent(new Event("hashchange"));
    await tick();
    expect(root.querySelector(".start")).toBeNull();
    expect(tab(root, "Help").getAttribute("aria-current")).toBe("page");
    // Help's firmware lines go to their tab
    button("Recovery, in the Firmware tab").click();
    await until(() => tab(root, "Firmware").getAttribute("aria-current") === "page");
    expect(root.querySelector("#recovery")).not.toBeNull();
  });

  it("the start screen with a unit chosen: what it is now, and the way back to the tab last shown", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Sounds");
    button("Change unit").click();
    await until(() => !!root.querySelector(".start"));
    expect(root.querySelector(".note.now")!.textContent).toContain("Now: SR-18 on V2.07 ✓");
    expect(root.querySelector(".note.now")!.textContent).toContain("Demo unit A");
    button("Back to Sounds").click();
    await until(() => !!root.querySelector("nav.tabs-bar"));
    await until(() => tab(root, "Sounds").getAttribute("aria-current") === "page");
    expect(location.hash).toBe("#sounds");
  });

  it("a Demo unit on stock firmware opens at the Firmware tab (it answers nothing, as a real one)", async () => {
    mount();
    await enterDemo(root, "demo-stock", false);
    expect(location.hash).toBe("#firmware");
    expect(root.querySelector("#fw-file")).not.toBeNull();
  });

  it("the firmware way in: the Firmware tab, at the stock file (a stock Demo unit without Web MIDI)", async () => {
    mount();
    await tick();
    button("Put V2.07 on it").click();
    await until(() => !!root.querySelector("header .status"));
    expect(location.hash).toBe("#firmware");
    expect(root.querySelector("#fw-file")).not.toBeNull();
    expect(root.querySelector("header .statusline")!.textContent).toContain("Demo unit B");
  });

  it("stock with THRU on: silence after 3 tries, the cable test only when pressed sees one echo, and the way to Firmware", async () => {
    mount();
    await enterDemo(root, "demo-stock-thru");
    await until(() => root.textContent!.includes("tried 3 times"), 6000);
    await new Promise((r) => setTimeout(r, 800));
    expect(root.textContent).not.toContain("came back");
    button("Test the cable").click();
    await until(() => root.textContent!.includes("came back"), 3000);
    expect(root.textContent).toContain("came back 1 time ✓");
    expect(root.textContent).toContain("The cable is OK, so the unit runs stock firmware");
    expect(root.textContent).toContain("hold SYSTEM SETUP");
    button("put V2.07 on it in Firmware").click();
    await until(() => tab(root, "Firmware").getAttribute("aria-current") === "page");
  }, 10000);

  it("error reply", async () => {
    mount();
    await enterDemo(root, "demo-error");
    await until(() => root.textContent!.includes("answered the check with an error"));
    expect(root.querySelector('[title="refused op 0"]')).not.toBeNull();
    expect(button("Check again").disabled).toBe(false);
  });

  it("captures a user-memory dump from the demo unit, in Backup & restore", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    button("Save your patterns & songs").click();
    await tick();
    button("Demo: send a dump").click();
    await until(() => root.textContent!.includes("Captured"));
    expect(root.textContent).toContain("3 packets, count matches");
    expect(root.textContent).toContain("V1.02, V1.06d");
    button("Download .syx");
  });
});

describe("the XR20 notes", () => {
  const found = (byte: number) => {
    const [key, product] = productOf(byte);
    return { ok: true as const, id: { byte, key, product, header: "sr18" as const, warning: null } };
  };
  it("apply to an XR20 and to an unknown byte (the firmware treats any non-zero byte as an XR20), not to an SR-18", () => {
    expect(isXr20(found(0))).toBe(false);
    expect(isXr20(found(1))).toBe(true);
    expect(isXr20(found(7))).toBe(true);
    expect(isXr20({ ok: false, message: "no peek reply" })).toBe(false);
    expect(isXr20(null)).toBe(false);
  });
});
