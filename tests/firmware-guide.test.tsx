// @vitest-environment happy-dom
/**
 * The Firmware tab for an owner doing it once (mock-up M1 to M5, 24 Dec 2026), on the Demo units:
 * - each way starts with its own "Is this for me?" (the go-back one says what is lost and what is not known);
 * - a send lights only after step 0 (the user memory saved, or skipped) and the risks box ticked; the tick belongs to
 *   the way it was given for;
 * - step 0 saves through the SEND OUT capture and keeps the file for Restore;
 * - step 1 links the Internet Archive copy of Alesis' zip and names the file inside it;
 * - the send steps carry the "Nothing happens?" table (also in Help), and say the page can't check Download Ready;
 * - step 4 tells "Download Ready still on screen" from "a pattern on screen" in words; step 5 opens the Panel;
 * - Help links the install guide; Backup & restore links the factory sound ROM dump for an owner with no backup.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render, type ComponentChild } from "preact";
import { App } from "../src/ui/App";
import { CheckResult, forgetStockFile } from "../src/ui/FirmwareView";
import { FW_LINKS, FW_TROUBLE } from "../src/ui/FirmwareGuide";
import { HelpView } from "../src/ui/HelpView";
import { MemoryStores } from "../src/rom/dumpstore";
import { DEMO_LABEL, demoConnection, resetDemos } from "../src/ui/connection";
import { claim, isTested } from "../src/tested";
import { enterDemo, openTab } from "./helpers";

let root: HTMLElement;

function mount(stores = new MemoryStores()) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} demoSpeed={100000} />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
  forgetStockFile();
  resetDemos();
  if (location.hash) history.replaceState(null, "", location.pathname);
});

async function until(cond: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 40));
const main = () => root.querySelector("main") as HTMLElement;
const text = () => main().textContent ?? "";

function button(label: string, within: ParentNode = main()): HTMLButtonElement {
  const b = [...within.querySelectorAll("button")].find((x) => x.textContent?.includes(label));
  if (!b) throw new Error(`no button "${label}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}
const risks = () => main().querySelector("input[aria-label=\"I've read what can go wrong\"]") as HTMLInputElement;

async function firmwareTab(unit = "demo-stock") {
  mount();
  await enterDemo(root, unit);
  await openTab(root, "Firmware");
  await until(() => text().includes("Your stock update file"));
  button("Demo: use the Demo unit's made-up stock file").click();
  await until(() => text().includes("4 edits applied"));
}

describe("is this for me", () => {
  it("the update way: who it is for, what it needs, the time, and what is lost (user memory not checked)", async () => {
    await firmwareTab();
    const forMe = main().querySelector(".fw-forme") as HTMLElement;
    const t = forMe.textContent!;
    expect(t).toContain("Put V2.07 on your SR-18");
    expect(t).toContain("at your own risk");
    expect(t).toContain("on firmware V1.02 (tried on a unit)");
    expect(t).toContain("hold SYSTEM SETUP while you switch it on");
    expect(t).toContain("SR-16, SR-18 units on any other version");
    expect(t).toContain("a USB MIDI interface that passes SysEx both ways, and two MIDI cables");
    expect(t).toContain("about 5 minutes: 3½ minutes of sending, then a restart");
    expect(t).toContain("nothing in the sound ROM");
    expect(t).toContain("a V2.07 send kept them byte for byte when it was tried on a unit");
    expect(isTested("firmware.user-memory")).toBe(true);
    expect(isTested("firmware.user-memory-stock")).toBe(true);
    expect(forMe.querySelector(".tag[title*='user memory']")).toBeNull(); // tried on a unit for a V2.07 send
  });

  it("the go-back way: what is lost (the monitor, and what needs it) and that a stock send kept user memory", async () => {
    await firmwareTab("demo-v207");
    ([...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement).click();
    await settle();
    const t = (main().querySelector(".fw-forme") as HTMLElement).textContent!;
    expect(t).toContain("Go back to stock 1.02");
    expect(t).toContain("at your own risk");
    expect(t).toContain("the V2.07 monitor, and with it everything on this page that needs it");
    expect(t).not.toContain("Not known");
    expect(t).toContain("patterns, songs and Drum Sets: a stock 1.02 send kept them byte for byte when it was tried on a unit");
    expect(t).not.toContain("not yet checked");
    expect(t).not.toContain("Put V2.07 on your SR-18");
  });
});

describe("step 1: where Alesis' file is", () => {
  it("links the Internet Archive copy, says how to open the zip, and names the file inside", async () => {
    await firmwareTab();
    const link = [...main().querySelectorAll("a")].find((a) => a.href === FW_LINKS.firmwareZip);
    expect(link).toBeDefined();
    expect(link!.getAttribute("rel")).toContain("noopener");
    expect(text()).toContain("sr18-fw-1.02.zip, 223 KB");
    expect(text()).toContain("Mac: double-click the zip. Windows: right-click it → Extract All.");
    expect(text()).toContain("choose ld32-app-1.02.syx here");
    expect(text()).toContain("makes V2.07 from it in this browser, and checks that too. Nothing is uploaded.");
  });
});

describe("the send lights only after step 0 and the risks box", () => {
  it("update: neither alone is enough; both light it; unticking dims it again", async () => {
    await firmwareTab();
    const send = () => button("Send V2.07 to the unit");
    expect(send().disabled).toBe(true);
    expect(text()).toContain("after step 0 (save, or skip) and the box above");
    expect(text()).toContain("This page is not from Alesis. Using it is at your own risk.");
    risks().click();
    await settle();
    expect(send().disabled).toBe(true);
    expect(text()).toContain("after step 0 (save, or skip)");
    button("Skip: nothing to keep").click();
    await settle();
    expect(send().disabled).toBe(false);
    expect(send().classList.contains("primary")).toBe(true);
    risks().click();
    await settle();
    expect(send().disabled).toBe(true);
    risks().click();
    await settle();
    send().click();
    await until(() => text().includes("Hold REC and switch it on"));
  });

  it("go back: the factory check passed is not enough; the tick given on the update way doesn't carry over", async () => {
    await firmwareTab("demo-v207");
    button("Skip: nothing to keep").click();
    risks().click();
    await settle();
    expect(button("Send V2.07 to the unit").disabled).toBe(false);
    ([...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement).click();
    await settle();
    expect(risks().checked).toBe(false);
    // step 0 belongs to the send it was made for: the other goal asks again, and the check (which keeps the unit's
    // lock once it has a result) waits for it
    expect(button("Check the sound ROM").disabled).toBe(true);
    expect(button("Skip: nothing to keep")).toBeTruthy();
    button("Skip: nothing to keep").click();
    await settle();
    button("Check the sound ROM").click();
    await until(() => text().includes("the sound ROM is factory"));
    await settle();
    const send = () => button("Send stock 1.02");
    // the check's pass reaches the send's row, which still waits for the box
    await until(() => text().includes("after the box above"));
    expect(send().disabled).toBe(true);
    risks().click();
    await until(() => !send().disabled);
  }, 20000);
});

describe("step 0: save first", () => {
  it("a browser that keeps only in memory: not called saved; the send waits for the owner's own download", async () => {
    mount(new MemoryStores());
    await enterDemo(root, "demo-stock");
    await openTab(root, "Firmware");
    await until(() => text().includes("0. Save your patterns, songs and Drum Sets"));
    button("Save them now").click();
    await until(() => text().includes("SEND OUT MIDI?"));
    await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: send a dump from the demo unit")));
    button("Demo: send a dump from the demo unit").click();
    await until(() => text().includes("didn't keep it for later"));
    expect(text()).not.toContain("✓ Saved, and kept in this browser");
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => text().includes("4 edits applied"));
    risks().click();
    await settle();
    expect(button("Send V2.07 to the unit").disabled).toBe(true);
    button("I've downloaded it").click();
    await until(() => !button("Send V2.07 to the unit").disabled);
  }, 20000);

  it("saves through SEND OUT MIDI, keeps the file for Restore, and counts as done", async () => {
    // a store that outlasts the tab (as OPFS does): only then is it "kept in this browser"
    const stores = Object.assign(new MemoryStores(), { kind: "opfs" }) as unknown as MemoryStores;
    mount(stores);
    await enterDemo(root, "demo-stock");
    await openTab(root, "Firmware");
    await until(() => text().includes("0. Save your patterns, songs and Drum Sets"));
    expect(text()).toContain("SYSTEM SETUP → SEND OUT MIDI?, then REC");
    button("Save them now").click();
    await until(() => text().includes("SEND OUT MIDI?"));
    await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: send a dump from the demo unit")));
    button("Demo: send a dump from the demo unit").click();
    await until(() => text().includes("✓ Saved, and kept in this browser"));
    const names = await (stores as unknown as MemoryStores).open(DEMO_LABEL).list();
    expect(names.some((n) => /^sr18-user-memory-.*\.syx$/.test(n))).toBe(true);
    expect(text()).not.toContain("Skip: nothing to keep");
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => text().includes("4 edits applied"));
    risks().click();
    await until(() => !button("Send V2.07 to the unit").disabled);
  }, 20000);
});

describe("the send steps", () => {
  it("carry the Nothing happens? table and say the page can't check Download Ready", async () => {
    await firmwareTab();
    button("Skip: nothing to keep").click();
    risks().click();
    await settle();
    button("Send V2.07 to the unit").click();
    await until(() => text().includes("Hold REC and switch it on"));
    expect(text()).toContain("in Download Ready the SR-18 answers nothing the page knows of, so the page can't check");
    const table = main().querySelector(".fw-trouble table") as HTMLTableElement;
    expect(table.textContent).toContain("The counter ends near 447k, then nothing more");
    expect(table.textContent).toContain("seen on our unit after a V2.07 send, 24 Dec 2026");
    expect(table.textContent).toContain("not seen on our unit");
    // the mock-ups and the rest of the step don't show before the send: they belong to choosing it
    expect(main().querySelector(".fw-forme")).toBeNull();
    expect(text()).not.toContain("0. Save your patterns");
  });

  it("every row of the table says whether our unit showed it", () => {
    for (const r of FW_TROUBLE) expect(r.ours).toMatch(/^(seen on our unit|not seen on our unit)/);
    expect(FW_TROUBLE.filter((r) => r.ours.startsWith("seen on our unit after")).map((r) => r.id)).toEqual(["F1"]);
  });
});

describe("step 4 and step 5", () => {
  function show(node: ComponentChild) {
    root = document.createElement("div");
    document.body.append(root);
    render(node, root);
  }

  it("nothing answered: Download Ready still on screen and a pattern on screen told apart, and Send again", async () => {
    let again = 0;
    show(<CheckResult check={{ c: "done", result: { state: "silent" } as any }} want="V2.07" again={() => again++} />);
    const t = root.textContent!;
    expect(t).toContain("Nothing answered in 60 s. What does the SR-18's screen show?");
    expect(t).toContain("Download Ready, still: it wasn't restarted");
    expect(t).toContain("or the send didn't finish: send again");
    expect(t).toContain("A pattern (its normal screen): most likely it is still on stock");
    expect(t).toContain("V1.02 means stock, so send again");
    (([...root.querySelectorAll("button")].find((b) => b.textContent === "Send again")) as HTMLButtonElement).click();
    expect(again).toBe(1);
  });

  it("V2.07 answers: step 5, first use, with the Panel first and then the ROM backup", async () => {
    let panel = 0;
    let backup = 0;
    show(
      <CheckResult
        check={{ c: "done", result: { state: "ok", ver: 1, sig: 77 } as any }}
        want="V2.07"
        goPanel={() => panel++}
        goBackup={() => backup++}
      />,
    );
    const t = root.textContent!;
    expect(t).toContain("The unit runs V2.07");
    expect(t).toContain("5. First use");
    expect(t).toContain("Press a pad on the page: the SR-18 plays it");
    expect(t).toContain("back up the sound ROM (Backup & restore, about 8 h) before any sample work");
    (([...root.querySelectorAll("button")].find((b) => b.textContent === "Open the Panel")) as HTMLButtonElement).click();
    (([...root.querySelectorAll("button")].find((b) => b.textContent!.includes("ROM backup in Backup & restore")) as HTMLButtonElement)).click();
    expect([panel, backup]).toEqual([1, 1]);
  });

  it("on the page: after the update and the check, Open the Panel goes to the Panel; the unit must show VERSION V2.07", async () => {
    await firmwareTab();
    const sim = demoConnection("demo-stock").sim!;
    button("Skip: nothing to keep").click();
    risks().click();
    await settle();
    button("Send V2.07 to the unit").click();
    await until(() => [...main().querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: switch off, hold REC")));
    button("Demo: switch off, hold REC").click();
    await until(() => text().includes("Demo unit's screen: Download Ready"));
    (main().querySelector("input[aria-label=\"The SR-18's screen says Download Ready\"]") as HTMLInputElement).click();
    await until(() => !button("send V2.07").disabled);
    button("send V2.07").click();
    await until(() => text().includes("Sent V2.07"));
    expect(text()).toContain("What the unit itself must show: switch it off, hold SYSTEM SETUP and switch it on. The screen shows VERSION, then V2.07.");
    button("Demo: power-cycle the unit").click();
    button("Check the update took").click();
    await until(() => text().includes("5. First use"));
    expect(sim.os).toBe("V2.07");
    button("Open the Panel").click();
    await until(() => root.querySelector(".tabbtn.current")?.textContent === "Panel");
  }, 30000);
});

describe("Help and Backup & restore", () => {
  it("Help's Nothing happens? has the firmware table; More links the install guide and the Internet Archive items", () => {
    root = document.createElement("div");
    document.body.append(root);
    render(<HelpView />, root);
    const nothing = root.querySelector("#help-nothing") as HTMLElement;
    expect(nothing.textContent).toContain("While sending firmware (Download Ready)");
    expect(nothing.textContent).toContain("The counter ends near 447k, then nothing more");
    const hrefs = [...root.querySelectorAll("#help-more a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain(FW_LINKS.install);
    expect(hrefs).toContain(FW_LINKS.firmwareZip);
    expect(hrefs).toContain(FW_LINKS.soundRom);
    expect(FW_LINKS.install).toBe("https://github.com/jonnosan/sr18-librarian/blob/main/INSTALL.md");
  });

  it("Backup & restore offers the factory sound ROM dump, saying it is not the owner's own backup", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    await until(() => !!main().querySelector(".fw-factory-rom"));
    const p = main().querySelector(".fw-factory-rom") as HTMLElement;
    expect(p.querySelector("a")!.getAttribute("href")).toBe("https://archive.org/details/alesis-sr18-sound-rom-v1.06d");
    expect(p.textContent).toContain("SOUNDROM V1.06d");
    expect(p.textContent).toContain("Import a backup .tar");
    expect(p.textContent).toContain("the page checks all 32 banks on import");
    expect(p.textContent).toContain("It is the factory sound ROM, not your own unit's backup");
  });
});
