// @vitest-environment happy-dom
/**
 * Step 2 and Recovery against the Demo units, the Demo unit sped up so the streams take milliseconds:
 * - a stock demo unit flashed with the demo V2.07 built from the page's made-up stock file answers the ping after
 *   a power cycle, and goes silent again after "Send stock 1.02 instead";
 * - a file that is neither firmware is refused; a real unit (a fake Web MIDI port) refuses the demo file and
 *   nothing is sent to it;
 * - a recovery from a complete backup rewrites a blanked sector of the Demo unit; with no backup it is refused.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, demoConnection, demoRom } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { demoStockFile } from "../src/loader/firmware";

let root: HTMLElement;

function mount(stores = new MemoryStores()) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} demoSpeed={100000} />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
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
  const sel = root.querySelector("select") as HTMLSelectElement;
  sel.value = id;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => root.textContent!.includes("not checked"));
}

async function pickFile(name: string, bytes: Uint8Array) {
  const input = root.querySelector("input[type=file]") as HTMLInputElement;
  const file = new File([bytes as BlobPart], name);
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

async function flash(what: string) {
  // wait for the button itself: the check's own text may already mention Download Ready
  await until(() => [...root.querySelectorAll("button")].some((b) => b.textContent!.includes("Demo: switch off, hold REC")));
  button("Demo: switch off, hold REC").click();
  await until(() => root.textContent!.includes("Demo unit's screen: Download Ready"));
  button(`send ${what}`).click();
  await until(() => root.textContent!.includes(`Sent ${what}`));
}

describe("step 2 with the Demo unit", () => {
  it("flashes a stock demo unit to V2.07: the monitor answers; then back to stock: silent", async () => {
    mount();
    await choose("demo-stock");
    const sim = demoConnection("demo-stock").sim!;
    expect(sim.os).toBe("1.02");
    button("2 Firmware").click();
    await until(() => root.textContent!.includes("Your stock update file"));
    button("Demo: use the Demo unit's made-up stock file").click();
    await until(() => root.textContent!.includes("4 edits applied"));
    expect(root.textContent).toContain("the Demo unit's made-up stock 1.02 (demo only)");
    expect(root.textContent).toContain("= the demo V2.07 ✓");
    button("Download V2.07 .syx");
    button("Send V2.07 to the unit").click();
    await until(() => root.textContent!.includes("Hold REC and switch it on"));
    expect(root.textContent).toContain("1,707 messages, about");
    // from here until the stream is over nothing else may talk to the unit: no header check, no unit change
    const header = root.querySelector("header") as HTMLElement;
    await until(() => button("Check unit", header).disabled);
    expect((root.querySelector("select") as HTMLSelectElement).disabled).toBe(true);
    button("1 Check").click();
    expect(root.textContent).toContain("Hold REC and switch it on"); // the flow stays mounted (hidden)
    button("2 Firmware").click();
    await flash("V2.07");
    expect(sim.downloadBytes).toBe(1706 * 192 + 80);
    expect(sim.downloadState).toBe("ready");
    button("Demo: power-cycle the unit").click();
    button("Check unit", main()).click();
    await until(() => root.textContent!.includes("The V2.07 monitor answers (1,77)"));
    expect(sim.os).toBe("V2.07");

    button("Send stock 1.02 instead").click();
    await flash("stock 1.02");
    button("Demo: power-cycle the unit").click();
    expect(sim.os).toBe("1.02");
    expect(root.textContent).toContain("Stock 1.02 answers nothing over MIDI");
  }, 30000);

  it("refuses a file that is neither firmware", async () => {
    mount();
    await choose("demo-v207");
    button("2 Firmware").click();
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
    const sel = root.querySelector("select") as HTMLSelectElement;
    if (sel.value !== "midi") {
      sel.value = "midi";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await until(() => root.textContent!.includes("Allow MIDI access"));
    button("Allow MIDI access").click();
    await until(() => root.textContent!.includes("not checked"));
    button("2 Firmware").click();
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
    const sel = root.querySelector("select") as HTMLSelectElement;
    if (sel.value !== "midi") {
      sel.value = "midi";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await until(() => root.textContent!.includes("Allow MIDI access"));
    button("Allow MIDI access").click();
    await until(() => root.textContent!.includes("not checked"));
    button("Recovery").click();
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
    button("Recovery").click();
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
    button("Recovery").click();
    await until(() => root.textContent!.includes("Complete: SHA256SUMS: 32 file(s) verified"));
    const sector = main().querySelector("select[aria-label=Sector]") as HTMLSelectElement;
    expect(sector.options.length).toBe(252);
    expect(sector.value).toBe(String(0x480000));
    sector.value = String(0x200000);
    sector.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => !button("Build", main()).disabled);
    button("Build", main()).click();
    await until(() => root.textContent!.includes("Recovery for sector 0x0200000"));
    button("Download .syx", main());
    button("Demo: blank this sector").click();
    await until(() => root.textContent!.includes("is now blank"));
    button("Send", main()).click();
    await flash("sector 0x0200000");
    button("Demo: compare the sector").click();
    await until(() => root.textContent!.includes("now matches your backup byte for byte"));
  }, 60000);
});
