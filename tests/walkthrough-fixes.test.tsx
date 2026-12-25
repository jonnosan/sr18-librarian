// @vitest-environment happy-dom
/**
 * What an outsider's walkthrough on the Demo unit found, each fixed and kept fixed:
 * - one time estimate for the ROM backup everywhere (about 8 h, about 15 min a bank);
 * - after the ROM backup, "Next" is the user-memory backup first, then Drum Sets;
 * - Restore's and Recovery's ROM-backup line says a backup is running while one runs, not "no backup yet";
 * - Restore's file choice says "Choose" when nothing comes before it, "Or choose" when something does;
 * - no space before a colon in the user-memory capture's header line, and the Demo unit's made-up header explained;
 * - going back to stock is numbered 1, 2, 3; the stock file chosen once comes back after another tab;
 * - the Download Ready send waits for the owner's word that the screen says so;
 * - Recovery names sectors in a player's words, the flash address only in a small secondary line.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, demoRom } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { forgetStockFile } from "../src/ui/FirmwareView";
import { sectorWords, sectorsWords } from "../src/ui/RecoveryView";
import { enterDemo, openTab } from "./helpers";
import { acceptRisks } from "./fw-helpers";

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
  vi.restoreAllMocks();
});

async function until(cond: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function buttons(text: string, within: ParentNode = root): HTMLButtonElement[] {
  return [...within.querySelectorAll("button")].filter((x) => x.textContent?.includes(text)) as HTMLButtonElement[];
}

function button(text: string, within: ParentNode = root): HTMLButtonElement {
  const b = buttons(text, within)[0];
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b;
}

const main = () => root.querySelector("main") as HTMLElement;
const text = () => root.textContent ?? "";

/** A complete backup of the Demo unit in the store (`upTo` banks of it, the sums only when all 32 are in). */
async function demoBackup(stores: MemoryStores, upTo = 32) {
  const store = stores.open(DEMO_LABEL);
  const rom = demoRom();
  for (let b = 0; b < upTo; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(b * BANK_BYTES, Math.min((b + 1) * BANK_BYTES, rom.length)));
    await store.put(binName(b), bank);
  }
  if (upTo === 32) await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
}

describe("the ROM backup's time, one estimate everywhere", () => {
  it("the Demo note, Drum Sets and Help all say about 8 h; nothing says 6 hours", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Demo unit: it runs 400 times"));
    expect(text()).toContain("about 8 h over MIDI (about 15 min a bank)");
    expect(text()).toContain("instead of about 8 h.");
    expect(text()).not.toMatch(/6 h(ours)?\b/);
    await openTab(root, "Drum Sets");
    await until(() => text().includes("Before you start"));
    expect(text()).toContain("about 8 h over MIDI, about 15 min a bank");
    await openTab(root, "Help");
    expect(text()).toContain("about 8 h on a real unit (about 15 min a bank)");
    expect(text()).not.toContain("8 hours");
  }, 20000);
});

describe("after the ROM backup", () => {
  it("Next is the user-memory backup (scrolled to), then Drum Sets", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores);
    mount(stores);
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Backup complete and verified"));
    const next = [...main().querySelectorAll("p")].find((p) => p.textContent?.startsWith("Next:")) as HTMLElement;
    const order = [...next.querySelectorAll("button")].map((b) => b.textContent);
    expect(order).toEqual(["User-memory backup (your patterns, songs and Drum Sets) ↓", "Drum Sets →"]);
    const scrolled: string[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this.id);
    });
    (next.querySelector("button") as HTMLButtonElement).click();
    expect(scrolled).toEqual(["usermem"]);
    expect(document.getElementById("usermem")?.textContent).toContain("User-memory backup: your patterns, songs and Drum Sets");
  }, 20000);
});

describe("while a ROM backup runs", () => {
  it("Restore's Factory sound ROM says a backup is being made, and goes back to the backup's state after", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores, 31); // one bank left: the run is short
    mount(stores);
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    await until(() => text().includes("Resume the backup"));
    const restoreCard = () => document.getElementById("restore") as HTMLElement;
    await until(() => !!restoreCard()?.textContent?.includes("ROM backup"));
    expect(restoreCard().textContent).not.toContain("A ROM backup of this unit is being made");
    button("Resume the backup").click();
    await until(() => !!restoreCard().textContent?.includes("A ROM backup of this unit is being made (above)"));
    expect(restoreCard().querySelector("dd .bad")).toBeNull();
    await until(() => text().includes("Backup complete and verified"), 60000);
    await until(() => !!restoreCard().textContent?.includes("Complete: SHA256SUMS: 32 file(s) verified"));
    expect(restoreCard().textContent).not.toContain("is being made");
  }, 90000);
});

describe("Restore: choosing a user-memory file", () => {
  it("says Choose when nothing comes before it, Or choose once a capture is offered", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    const restoreCard = () => document.getElementById("restore") as HTMLElement;
    await until(() => !!restoreCard()?.textContent?.includes("Choose a .syx file:"));
    expect(restoreCard().textContent).not.toContain("Or choose");
    button("Save your patterns & songs").click();
    await new Promise((r) => setTimeout(r, 20));
    button("Demo: send a dump").click();
    await until(() => text().includes("Captured"));
    await until(() => !!restoreCard().textContent?.includes("Or choose a .syx file:"));
  }, 20000);
});

describe("the user-memory capture's header line", () => {
  it("has no space before its colon, and says the Demo unit's header is made up", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Backup & restore");
    button("Save your patterns & songs").click();
    await new Promise((r) => setTimeout(r, 20));
    button("Demo: send a dump").click();
    await until(() => text().includes("Captured"));
    const usermem = document.getElementById("usermem")!.textContent!;
    expect(usermem).toContain("Its header names V1.02, V1.06d: the firmware's version, then the sound ROM's");
    expect(usermem).not.toMatch(/\w :/);
    expect(usermem).toContain("The Demo unit's dump is made up: its header always names V1.02, whatever the Demo unit runs.");
    expect(usermem).toContain("A real SR-18 on V2.07 names V2.07 there.");
  }, 20000);
});

describe("Firmware: going back to stock", () => {
  it("its steps are numbered 1, 2, 3 in order, and the stock file comes back after another tab", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => text().includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => text().includes("the Demo unit's made-up stock 1.02 (demo only)"));
    ([...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement).click();
    await until(() => text().includes("Check the sound ROM is factory"));
    const heads = () => [...main().querySelectorAll("h3")].map((h) => h.textContent ?? "").filter((h) => /^\d\./.test(h));
    expect(heads()).toEqual(["0. Save your patterns, songs and Drum Sets", "1. Your stock update file", "2. Check the sound ROM is factory"]);
    await acceptRisks(root);
    button("Check the sound ROM").click();
    await until(() => !button("Send stock 1.02", main()).disabled);
    button("Send stock 1.02", main()).click();
    await until(() => text().includes("Hold REC and switch it on"));
    expect(heads()).toEqual(["1. Your stock update file", "3. Put the unit in Download Ready"]);
    button("Not now", main()).click();

    // another tab and back: the file is still chosen
    await openTab(root, "Panel");
    expect(text()).not.toContain("Your stock update file");
    await openTab(root, "Firmware");
    await until(() => text().includes("the Demo unit's made-up stock 1.02 (demo only)"));
    await until(() => text().includes("4 edits applied")); // the build runs after the file is read: wait, don't race it
  }, 30000);

  it("nothing is remembered before a file is chosen, nor kept in the browser's storage", async () => {
    const before = { ...localStorage };
    mount();
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => text().includes("Your stock update file"));
    expect(text()).not.toContain("made-up stock 1.02 (demo only)");
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => text().includes("4 edits applied"));
    expect({ ...localStorage }).toEqual(before);
    expect(Object.keys(sessionStorage)).toEqual([]);
  }, 20000);
});

describe("the Download Ready send", () => {
  it("waits for the owner's word that the screen says Download Ready, and only then is the main action", async () => {
    mount();
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => text().includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => text().includes("4 edits applied"));
    await acceptRisks(root);
    button("Send V2.07 to the unit").click();
    await until(() => text().includes("Hold REC and switch it on"));
    const send = () => button("It says Download Ready: send V2.07", main());
    expect(send().disabled).toBe(true);
    expect(send().classList.contains("primary")).toBe(false);
    const steps = [...main().querySelectorAll("ol.plain li")].map((li) => li.textContent ?? "");
    expect(steps[0]).toBe("Switch the SR-18 off.");
    expect(steps[1]).toContain('Keep holding REC until the screen says "Download Ready"');
    expect(steps[2]).toContain("The page can't see the unit's screen");
    const tick = main().querySelector("input[aria-label=\"The SR-18's screen says Download Ready\"]") as HTMLInputElement;
    tick.click();
    await until(() => !send().disabled);
    expect(send().classList.contains("primary")).toBe(true);
  }, 20000);
});

describe("Recovery's sectors in a player's words", () => {
  it("names a sector by its number among the 252 and its bank", () => {
    expect(sectorWords(0x80000)).toBe("sector 1 of 252 (bank 00)");
    expect(sectorWords(0x200000)).toBe("sector 13 of 252 (bank 02)");
    expect(sectorWords(32 * BANK_BYTES - 0x20000)).toBe("sector 252 of 252 (bank 31)");
    expect(sectorsWords([0x80000, 0xa0000])).toBe("sector 1 of 252 (bank 00), sector 2 of 252 (bank 00)");
  });

  it("the picker and its messages have no hex; the address is in a small secondary line", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores);
    mount(stores);
    await enterDemo(root);
    await openTab(root, "Firmware");
    await until(() => text().includes("Complete: SHA256SUMS: 32 file(s) verified"));
    const sel = main().querySelector("select[aria-label=Sector]") as HTMLSelectElement;
    expect([...sel.options].every((o) => !/0x/i.test(o.textContent ?? ""))).toBe(true);
    expect(sel.selectedOptions[0]?.textContent).toBe("Sector 33 of 252 (bank 04)");
    const secondary = [...main().querySelectorAll("p.muted.small")].find((p) => p.textContent?.includes("flash address"));
    expect(secondary?.textContent).toContain("0x0480000");
    button("Build", main()).click();
    await until(() => text().includes("Recovery for sector 33 of 252 (bank 04) built and checked"));
    const built = [...main().querySelectorAll("span.ok")].find((s) => s.textContent?.includes("Recovery for"));
    expect(built?.textContent).not.toMatch(/0x/i);
  }, 30000);
});
