// @vitest-environment happy-dom
/**
 * Step 3 and the Library against the Demo unit, with the stores in memory: the backup's last bank is read from the
 * Demo unit (31 banks are put in the store first, to keep the test quick), SHA256SUMS is written, and the Library
 * then opens it and lists the Demo unit's made-up samples, sounds and kits.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { DEMO_LABEL, demoRom } from "../src/ui/connection";
import { BANK_BYTES, MemoryStores, binName, dumpStatus } from "../src/rom/dumpstore";
import { safetyCopy } from "../src/rom/sums";
import { toHex } from "../src/core/wire";

let root: HTMLElement;

function mount(stores: MemoryStores) {
  root = document.createElement("div");
  document.body.append(root);
  render(<App stores={stores} />, root);
}

afterEach(() => {
  render(null, root);
  root.remove();
});

async function until(cond: () => boolean, ms = 20000) {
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

describe("step 3 and the Library with the Demo unit", () => {
  it("backs up the last bank, writes SHA256SUMS, and the Library opens the backup", async () => {
    const stores = new MemoryStores();
    const store = stores.open(DEMO_LABEL);
    const rom = demoRom();
    for (let b = 1; b < 32; b++) {
      const bank = new Uint8Array(BANK_BYTES).fill(0xff);
      bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
      await store.put(binName(b), bank);
    }
    mount(stores);
    await until(() => root.textContent!.includes("not checked"));
    button("3 Back up ROM").click();
    await until(() => root.textContent!.includes("31.0 / 32 MB"));
    expect(root.textContent).toContain("about 6 h over MIDI");
    expect(root.textContent).toContain("Demo unit: it runs 400 times faster than a real unit (about 588 KB/s)");
    button("Resume the backup").click();
    await until(() => root.textContent!.includes("SHA256SUMS ✓ all 32 banks"));
    expect(root.textContent).toContain("All 32 banks are in.");
    expect(root.textContent).toContain("Download .tar");
    const s = await dumpStatus(store);
    expect(s.done).toBe(32);
    expect(toHex(await store.read(binName(0)))).toBe(toHex(rom.subarray(0, BANK_BYTES)));
    expect((await safetyCopy(store)).ok).toBe(true);

    button("Library").click();
    await until(() => root.textContent!.includes("Open the library"));
    button("Open the library").click();
    await until(() => root.textContent!.includes("Samples 14"));
    expect(root.textContent).toContain("Sounds 12");
    expect(root.textContent).toContain("Kits 6");
    expect(root.textContent).toContain("de000001");
    expect(root.textContent).toContain("2: DemoKik1, DemoKik2");
    button("Sounds 12").click();
    await until(() => root.textContent!.includes("DemoBas1"));
    expect(root.textContent).toContain("3: drum:DemoKit1, drum:DemoKit2, drum:DemoKit3");
    button("Kits 6").click();
    await until(() => root.textContent!.includes("DemoKit2"));
    const filter = root.querySelector("input[type=search]") as HTMLInputElement;
    filter.value = "bass";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    await until(() => !root.textContent!.includes("DemoKit2"));
    expect(root.textContent).toContain("DemoSub");

    button("1 Check").click();
    await until(() => root.textContent!.includes("Check unit"));
    button("Check unit").click();
    await until(() => root.textContent!.includes("answers on"));
    expect(root.textContent).toContain("complete, with SHA256SUMS");
  }, 30000);

  it("refuses to start against a unit that does not answer as V2.07", async () => {
    const stores = new MemoryStores();
    mount(stores);
    const sel = root.querySelector("select") as HTMLSelectElement;
    sel.value = "demo-stock";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => root.textContent!.includes("not checked"));
    button("3 Back up ROM").click();
    await until(() => root.textContent!.includes("Start the backup"));
    button("Start the backup").click();
    await until(() => root.textContent!.includes("does not answer as V2.07"), 5000);
    expect(await stores.labels()).toEqual([]);
  });
});
