// @vitest-environment happy-dom
/**
 * Step 2 and Recovery against the Demo units, the Demo unit sped up so the streams take milliseconds:
 * - a stock demo unit flashed with the demo V2.07 built from the page's made-up stock file answers the ping after
 *   a power cycle, and goes silent again after "Send stock 1.02 instead";
 * - a file that is neither firmware is refused; a real unit (a fake Web MIDI port) refuses the demo file and
 *   nothing is sent to it;
 * - a recovery from a complete backup rewrites a blanked sector of the Demo unit; with no backup it is refused;
 * - going back to stock 1.02 is offered only after "Check the sound ROM is factory": all match (send enabled), a
 *   changed sector (listed, Restore offered, no send), an unknown sound ROM (the backup in this browser compared
 *   instead, or STOCK typed), a silent unit (a tick).
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { choosePorts, enterDemo, openTab, tab } from "./helpers";
import { DEMO_LABEL, demoConnection, demoRom, resetDemos } from "../src/ui/connection";
import { DEMO_EDIT_AT } from "../src/ui/StockCheck";
import { forgetStockFile } from "../src/ui/FirmwareView";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { demoStockFile } from "../src/loader/firmware";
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
  delete (navigator as any).requestMIDIAccess;
});

async function until(cond: () => boolean, ms = 10000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function button(text: string, within: ParentNode = root): HTMLButtonElement {
  const b = [...within.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

function main(): HTMLElement {
  return root.querySelector("main") as HTMLElement;
}

async function choose(id: string) {
  await enterDemo(root, id);
}

async function pickFile(name: string, bytes: Uint8Array) {
  const input = root.querySelector("input[type=file]") as HTMLInputElement;
  const file = new File([bytes as BlobPart], name);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Step 2's "Go back to stock 1.02" choice. */
async function revert() {
  const r = [...main().querySelectorAll("input[name=fw-goal]")][1] as HTMLInputElement;
  r.click();
  await new Promise((res) => setTimeout(res, 20));
}

async function flash(what: string) {
  // wait for the button itself: the check's own text may already mention Download Ready
  await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: switch off, hold REC")));
  button("Demo: switch off, hold REC").click();
  await until(() => root.textContent!.includes("Demo unit's screen: Download Ready"));
  // the owner's word that the screen says so comes first: the send waits for it
  expect(button(`send ${what}`).disabled).toBe(true);
  (main().querySelector("input[aria-label=\"The SR-18's screen says Download Ready\"]") as HTMLInputElement).click();
  await until(() => !button(`send ${what}`).disabled);
  button(`send ${what}`).click();
  await until(() => root.textContent!.includes(`Sent ${what}`));
}

describe("step 2 with the Demo unit", () => {
  it("flashes a stock demo unit to V2.07: the monitor answers; then back to stock: silent", async () => {
    mount();
    await choose("demo-stock");
    const sim = demoConnection("demo-stock").sim!;
    expect(sim.os).toBe("1.02");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => root.textContent!.includes("4 edits applied"));
    expect(root.textContent).toContain("the Demo unit's made-up stock 1.02 (demo only)");
    expect(root.textContent).toContain("= the demo V2.07 ✓");
    button("Download V2.07 .syx");
    await acceptRisks(root);
    button("Send V2.07 to the unit").click();
    await until(() => root.textContent!.includes("Hold REC and switch it on"));
    expect(root.textContent).toContain("1,707 messages, about");
    // from here until the stream is over nothing else may talk to the unit: no header check, no unit change
    const header = root.querySelector("header") as HTMLElement;
    await until(() => button("Check unit", header).disabled);
    expect(button("Change unit").disabled).toBe(true);
    expect(root.textContent).toContain("Hold REC and switch it on"); // the flow stays mounted (hidden)
    await openTab(root, "Firmware");
    await flash("V2.07");
    expect(sim.downloadBytes).toBe(1706 * 192 + 80);
    expect(sim.downloadState).toBe("ready");
    button("Demo: power-cycle the unit").click();
    button("Check the update took", main()).click();
    await until(() => root.textContent!.includes("The unit runs V2.07"));
    expect(sim.os).toBe("V2.07");
    // then every byte of it, checked on the unit against what the page built; the latch back at bank 0
    await until(() => root.textContent!.includes("Every byte of V2.07 is on the unit (checked against what this page built)"));
    expect(sim.bank).toBe(0);
    // the header shows what the check found, and step 3 is offered next
    await until(() => root.querySelector("header .status")!.textContent === "SR-18 on V2.07 ✓");
    button("ROM backup in Backup & restore →");
    // the revert part shows only once it is asked for
    expect(root.textContent).not.toContain("Check the sound ROM is factory");
    await revert();
    await acceptRisks(root);

    // back to stock: only after the sound ROM is checked factory
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("the sound ROM is factory"));
    await until(() => !button("Send stock 1.02", main()).disabled);
    button("Send stock 1.02", main()).click();
    await flash("stock 1.02");
    button("Demo: power-cycle the unit").click();
    expect(sim.os).toBe("1.02");
    expect(root.textContent).toContain("Stock 1.02 answers nothing over MIDI");
    expect(root.textContent).not.toContain("Every byte of V2.07"); // no check after stock: it has no monitor
    // and up to V2.07 again: choosing the other goal starts the send steps over (a unit, 24 Dec 2026: it kept
    // "Sent stock 1.02" and offered no send)
    ([...main().querySelectorAll("input[name=fw-goal]")][0] as HTMLInputElement).click();
    await until(() => [...main().querySelectorAll("button")].some((b) => b.textContent!.includes("Send V2.07 to the unit")));
    expect(root.textContent).not.toContain("Sent stock 1.02");
  }, 30000);

  it("a send that leaves bytes blank: the check after it says so, and a whole resend puts it right", async () => {
    mount();
    await choose("demo-stock");
    const sim = demoConnection("demo-stock").sim!;
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => root.textContent!.includes("4 edits applied"));
    await acceptRisks(root);
    button("Send V2.07 to the unit").click();
    await until(() => root.textContent!.includes("Hold REC and switch it on"));
    // the Demo unit's boot loader misjudges the erase at 0x40000, as our unit's did once
    const misjudge = [...main().querySelectorAll("label")].find((l) => l.textContent!.includes("misjudges the erase"));
    (misjudge!.querySelector("input") as HTMLInputElement).click();
    expect(sim.misjudgeErase.has(0x40000)).toBe(true);
    await flash("V2.07");
    expect(sim.eraseFailures).toBe(1);
    button("Demo: power-cycle the unit").click();
    button("Check the update took", main()).click();
    await until(() => root.textContent!.includes("Some of the firmware did not land"));
    expect(root.textContent).toContain(
      "✗ Some of the firmware did not land: bytes differ somewhere in NOR 0x40000-0x5ffff (1 of 3 pieces of 128 KB). Send V2.07 again, the whole of it (never part)",
    );
    expect(root.textContent).not.toContain("5. First use");
    expect(sim.bank).toBe(0);
    button("Send V2.07 again").click();
    await flash("V2.07");
    expect(sim.misjudgeErase.size).toBe(0); // once only: this send is whole
    button("Demo: power-cycle the unit").click();
    button("Check the update took", main()).click();
    await until(() => root.textContent!.includes("Every byte of V2.07 is on the unit"));
    expect(root.textContent).toContain("5. First use");
  }, 30000);

  it("refuses a file that is neither firmware", async () => {
    mount();
    await choose("demo-v207");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    await pickFile("song.syx", new Uint8Array([0xf0, 0x00, 0x00, 0x0e, 0x2d, 0x03, 0x01, 0xf7]));
    await until(() => root.textContent!.includes("Refused"));
    expect(root.textContent).toContain("neither Alesis' stock 1.02 update nor V2.07");
    expect(root.textContent).not.toContain("Send V2.07 to the unit");
    expect(root.textContent).not.toContain("Send stock 1.02 instead");
  });

  it("a real unit refuses the demo firmware, and nothing is sent to it", async () => {
    const sent: unknown[] = [];
    const port = (id: string, extra: object) => ({
      id,
      name: "Fake 4i4o",
      open: async () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      ...extra,
    });
    const access = {
      inputs: new Map([["in1", port("in1", {})]]),
      outputs: new Map([["out1", port("out1", { send: (d: unknown) => sent.push(d) })]]),
      onstatechange: null,
    };
    (navigator as any).requestMIDIAccess = async () => access;
    mount();
    await until(() => !!root.querySelector(".start"));
    button("Connect").click(); // asks for MIDI access, then offers the ports
    await choosePorts(root, "in1", "out1");
    button("Put V2.07 on it").click();
    await until(() => root.textContent!.includes("Your stock update file"));
    expect(root.textContent).not.toContain("Demo: use the Demo unit's made-up stock file");
    await pickFile("ld32-app-1.02.syx", demoStockFile());
    await until(() => root.textContent!.includes("Refused"));
    expect(root.textContent).toContain("made-up demo firmware, for the Demo unit only");
    expect(root.textContent).not.toContain("Send V2.07 to the unit");
    expect(root.textContent).not.toContain("4 edits applied");
    expect(sent).toEqual([]);
  });
});

async function realUnit(sent: unknown[]) {
  const port = (id: string, extra: object) => ({
    id,
    name: "Fake 4i4o",
    open: async () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    ...extra,
  });
  const access = {
    inputs: new Map([["in1", port("in1", {})]]),
    outputs: new Map([["out1", port("out1", { send: (d: unknown) => sent.push(d) })]]),
    onstatechange: null,
  };
  (navigator as any).requestMIDIAccess = async () => access;
}

async function demoBackup(stores: MemoryStores, label: string) {
  const store = stores.open(label);
  const rom = demoRom();
  for (let b = 0; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(b * BANK_BYTES, Math.min((b + 1) * BANK_BYTES, rom.length)));
    await store.put(binName(b), bank);
  }
  await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
}

describe("Recovery on a real unit", () => {
  it("never builds from the Demo unit's backup, whatever it is labelled", async () => {
    const sent: unknown[] = [];
    await realUnit(sent);
    const stores = new MemoryStores();
    await demoBackup(stores, "My SR-18");
    mount(stores);
    await until(() => !!root.querySelector(".start"));
    button("Connect").click(); // asks for MIDI access, then offers the ports
    await choosePorts(root, "in1", "out1");
    button("Put V2.07 on it").click();
    await until(() => root.textContent!.includes("Complete: SHA256SUMS: 32 file(s) verified"));
    button("Build", main()).click();
    await until(() => root.textContent!.includes("the Demo unit's backup (made-up sounds)"));
    expect(root.textContent).not.toContain("Recovery for sector");
    expect(sent).toEqual([]);
  }, 60000);
});

describe("Recovery with the Demo unit", () => {
  it("refuses without a complete ROM backup", async () => {
    mount();
    await choose("demo-v207");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("No ROM backup in this browser yet"));
    expect(button("Build", main()).disabled).toBe(true);
    expect(root.textContent).toContain("untested");
  });

  it("rebuilds a blanked sector from the backup", async () => {
    const stores = new MemoryStores();
    const store = stores.open(DEMO_LABEL);
    const rom = demoRom();
    for (let b = 0; b < 32; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, Math.min((b + 1) * BANK_BYTES, rom.length)));
      await store.put(binName(b), bank);
    }
    await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
    mount(stores);
    await choose("demo-v207");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Complete: SHA256SUMS: 32 file(s) verified"));
    const sector = main().querySelector("select[aria-label=Sector]") as HTMLSelectElement;
    expect(sector.options.length).toBe(252);
    expect(sector.value).toBe(String(0x480000));
    sector.value = String(0x200000);
    sector.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => !button("Build", main()).disabled);
    button("Build", main()).click();
    await until(() => root.textContent!.includes("Recovery for sector 13 of 252 (bank 02)"));
    button("Download .syx", main());
    button("Demo: blank this sector").click();
    await until(() => root.textContent!.includes("is now blank"));
    button("Send", main()).click();
    await flash("sector 13 of 252 (bank 02)");
    button("Demo: compare the sector").click();
    await until(() => root.textContent!.includes("now matches your backup byte for byte"));
  }, 60000);
});

describe("going back to stock 1.02: the sound-ROM check first", () => {
  async function stockStep(stores = new MemoryStores(), unitId = "demo-v207") {
    resetDemos();
    mount(stores);
    await choose(unitId);
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await revert();
    await until(() => root.textContent!.includes("Check the sound ROM is factory"));
    await acceptRisks(root);
    expect(root.textContent).toContain("SOUNDROM V1.06d, from one unit's dump. Other sound-ROM versions are untested");
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    return demoConnection(unitId).sim!;
  }

  const sendable = () => !button("Send stock 1.02", main()).disabled;
  /** Let Preact render what a click changed, so the next handler sees it. */
  const settle = () => new Promise((r) => setTimeout(r, 50));

  it("all sectors match: the stock send is enabled", async () => {
    await stockStep();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("All 252 sectors match the Demo unit's factory set"));
    await until(sendable);
  }, 30000);

  it("a pass no longer counts once the Demo changes the sound ROM after it", async () => {
    await stockStep();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("All 252 sectors match"));
    await until(sendable);
    button("Demo: change one of the unit's sounds").click();
    await until(() => button("Send stock 1.02", main()).disabled);
    expect(root.textContent).not.toContain("All 252 sectors match");
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("1 of 252 sound-ROM sectors differ"));
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
  }, 30000);

  it("a changed sector with no backup: said plainly, and stock stays locked with no override", async () => {
    await stockStep();
    button("Demo: change one of the unit's sounds").click();
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("Some of the unit's sounds are not the factory ones"));
    expect(root.textContent).toContain("Putting them back needs this unit's own complete ROM backup");
    expect(root.textContent).toContain("No ROM backup in this browser yet.");
    expect(root.textContent).toContain("Going back to stock 1.02 stays locked until the sounds are back");
    // nothing to type and nothing to tick: the sound ROM goes back first (stock 1.02 can't put it back)
    expect(root.querySelector("input[aria-label='Type STOCK']")).toBeNull();
    expect(root.textContent).not.toContain("Type STOCK");
    expect(root.textContent).not.toContain("I accept sending stock 1.02 without the check");
    await settle();
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
  }, 30000);

  it("a changed sector is listed, Restore offered, and nothing can be sent until it is back", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores, DEMO_LABEL);
    const sim = await stockStep(stores);
    const before = sim.nor.read(DEMO_EDIT_AT, 1)[0];
    button("Demo: change one of the unit's sounds").click();
    expect(sim.nor.read(DEMO_EDIT_AT, 1)[0]).not.toBe(before);
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("1 of 252 sound-ROM sectors differ from the Demo unit's factory set"));
    expect(root.textContent).toContain("0x0080000");
    expect(root.textContent).toContain("can't be put back (stock has no monitor)");
    button("Restore → Factory sound ROM");
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    expect(root.querySelector("input[aria-label='Type STOCK']")).toBeNull(); // no override for edits
    button("Demo: put that sound back").click();
    await settle();
    button("Check the sound ROM").click(); // the change cleared the last check
    await until(() => root.textContent!.includes("All 252 sectors match"));
    await until(sendable);
  }, 30000);

  it("a tick made the moment the check appears is kept: the unit's reset runs before anything can be pressed", async () => {
    resetDemos();
    mount();
    await choose("demo-v207");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    const box = () => main().querySelector(".stock-check label.check input") as HTMLInputElement | null;
    // the observer runs right after the render that adds the box, before the effects Preact leaves for after the paint
    const ticked = new Promise<void>((done) => {
      const seen = new MutationObserver(() => {
        if (!box()) return;
        seen.disconnect();
        box()!.click();
        done();
      });
      seen.observe(root, { childList: true, subtree: true });
    });
    await revert();
    await ticked;
    await settle();
    expect(box()!.checked).toBe(true);
    button("Skip: nothing to keep").click(); // step 0 comes before the check
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("isn't the SOUNDROM V1.06d set this page knows"), 20000);
  }, 30000);

  it("an unknown sound ROM with no backup: sent only after STOCK is typed", async () => {
    await stockStep();
    const v106d = () => main().querySelector("label.check input") as HTMLInputElement; // Demo: compare with SOUNDROM V1.06d
    if (!v106d().checked) v106d().click(); // set it, not toggle it: the page may already have it on
    await until(() => v106d().checked);
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("isn't the SOUNDROM V1.06d set this page knows"), 20000);
    expect(root.textContent).toContain("they stay in the sound ROM after going back to stock 1.02");
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    const typed = main().querySelector("input[aria-label='Type STOCK']") as HTMLInputElement;
    typed.value = "stok";
    typed.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    typed.value = "STOCK";
    typed.dispatchEvent(new Event("input", { bubbles: true }));
    await until(sendable);
    expect(root.textContent).toContain("without a passed check");
  }, 30000);

  it("an unknown sound ROM with this unit's backup in the browser: compared with that instead", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores, DEMO_LABEL);
    await stockStep(stores);
    const v106d = () => main().querySelector("label.check input") as HTMLInputElement;
    if (!v106d().checked) v106d().click(); // set it, not toggle it: the page may already have it on
    await until(() => v106d().checked);
    const checkBtn = () => button("Check the sound ROM");
    // the page's own state (not only the box) must say V1.06d before the press
    await until(() => checkBtn().dataset.against === "SOUNDROM V1.06d");
    checkBtn().click();
    await until(
      () =>
        root.textContent!.includes("Compare with this unit's backup in this browser") ||
        root.textContent!.includes("match the Demo unit's factory set"),
    );
    expect(root.textContent).not.toContain("match the Demo unit's factory set"); // compared with V1.06d, as ticked
    expect(root.querySelector("input[aria-label='Type STOCK']")).toBeNull(); // the backup first
    button("Compare with this unit's backup in this browser").click();
    await until(() => root.textContent!.includes("All 252 sectors match this unit's own backup in this browser"));
    await until(sendable);
  }, 60000);

  it("an Akai XR20: the notes, the check against its own backup, and the send allowed", async () => {
    const stores = new MemoryStores();
    await demoBackup(stores, DEMO_LABEL);
    resetDemos();
    mount(stores);
    await choose("demo-xr20");
    button("Check unit").click();
    await until(() => root.querySelector("header .status")!.textContent === "XR20 on V2.07 ✓");
    await openTab(root, "Firmware");
    await until(() => root.textContent!.includes("Your stock update file"));
    expect(main().textContent).toContain("Whether the XR20's own update file is the same is unconfirmed");
    button("Demo: use the Demo unit's made-up stock file").click();
    await revert();
    await until(() => root.textContent!.includes("Check the sound ROM is factory"));
    await acceptRisks(root);
    expect(main().textContent).toContain(
      "the built-in factory table (SOUNDROM V1.06d, an SR-18's) won't match — the check uses this unit's own ROM backup",
    );
    // the XR20 Demo compares with SOUNDROM V1.06d by default (an XR20's sounds are not it): no tick needed
    await until(() => (main().querySelector("label.check input") as HTMLInputElement).checked);
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("Compare with this unit's backup in this browser"));
    button("Compare with this unit's backup in this browser").click();
    await until(() => root.textContent!.includes("All 252 sectors match this unit's own backup in this browser"));
    await until(sendable);
    expect(demoConnection("demo-xr20").sim!.product).toBe("xr20");
  }, 60000);

  it("changed sounds, then checked again with the unit in Download Ready: no tick, stock stays locked", async () => {
    const sim = await stockStep();
    button("Demo: change one of the unit's sounds").click();
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("Some of the unit's sounds are not the factory ones"));
    sim.powerCycle("REC"); // Download Ready: the monitor is silent, as on stock 1.02
    button("Check again").click();
    await until(() => root.textContent!.includes("doesn't answer as V2.07"), 20000);
    expect(root.textContent).toContain("This page changed this unit's sound ROM, or a check found it changed");
    expect(root.textContent).not.toContain("I accept sending stock 1.02 without the check");
    await settle();
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    // back on V2.07 with the sounds put back: a check that finds it factory clears the mark
    sim.powerCycle();
    button("Demo: put that sound back").click();
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("All 252 sectors match"));
    await until(sendable);
  }, 40000);

  it("changed sounds, then an unknown-ROM comparison: no typed override either", async () => {
    await stockStep();
    button("Demo: change one of the unit's sounds").click();
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("Some of the unit's sounds are not the factory ones"));
    (main().querySelectorAll("label.check input")[0] as HTMLInputElement).click(); // compare with SOUNDROM V1.06d
    await settle();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("isn't the SOUNDROM V1.06d set this page knows"));
    expect(root.querySelector("input[aria-label='Type STOCK']")).toBeNull();
    expect(root.textContent).toContain("there is no typed way past the check");
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
  }, 40000);

  it("a pass holds the unit until the send; once let go (a new file chosen) the send asks for a new check", async () => {
    await stockStep();
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("All 252 sectors match"));
    await until(sendable);
    // choosing the file again lets go of the unit; the result on screen no longer counts
    button("Demo: use the Demo unit's made-up stock file").click();
    await settle();
    expect(root.textContent).toContain("All 252 sectors match"); // still on screen...
    button("Send stock 1.02", main()).click(); // ...but it no longer counts
    await until(() => root.textContent!.includes("The check above no longer counts"));
    expect(root.textContent).not.toContain("Demo: switch off, hold REC");
  }, 30000);

  it("a silent unit (already stock): sent only with the tick", async () => {
    await stockStep(new MemoryStores(), "demo-stock");
    button("Check the sound ROM").click();
    await until(() => root.textContent!.includes("doesn't answer as V2.07"), 20000);
    expect(root.textContent).toContain("already runs stock 1.02");
    expect(button("Send stock 1.02", main()).disabled).toBe(true);
    const tick = [...main().querySelectorAll("label.check")].find((l) => l.textContent!.includes("I accept"))!;
    (tick.querySelector("input") as HTMLInputElement).click();
    await until(sendable);
  }, 30000);
});
