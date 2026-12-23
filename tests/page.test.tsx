// @vitest-environment happy-dom
/**
 * The F1 page against the Demo units: no Web MIDI in this test browser, so the page shows the stop message and
 * the Demo units still work. Real time passes (the Demo unit waits in real time), so the silent cases take ~1.5 s.
 */
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { App } from "../src/ui/App";
import { isXr20 } from "../src/ui/product";
import { productOf } from "../src/core/monitor";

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

async function choose(id: string) {
  const sel = root.querySelector("select") as HTMLSelectElement;
  sel.value = id;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await until(() => root.textContent!.includes("not checked")); // the effect has connected the Demo unit
}

function button(text: string): HTMLButtonElement {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button "${text}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

describe("F1 page with the Demo units", () => {
  it("without Web MIDI shows the stop message and starts on a Demo unit", async () => {
    mount();
    await tick();
    expect(root.textContent).toContain("can't talk MIDI");
    expect((root.querySelector("select") as HTMLSelectElement).value).toBe("demo-v207");
    expect(root.textContent).toContain("2 Firmware");
    expect(root.textContent).toContain("built on jtx-remote");
  });

  it("V2.07: the unit answers", async () => {
    mount();
    await choose("demo-v207");
    button("Check unit").click();
    await until(() => root.textContent!.includes("answers on"));
    expect(root.textContent).toContain("V2.07 ✓");
    expect(root.querySelector('[title="monitor 1,77"]')).not.toBeNull();
    expect(root.querySelector("header .status")!.textContent).toBe("SR-18 on V2.07 ✓");
  });

  it("V2.07 on an SR-18: the product is shown, no XR20 note", async () => {
    mount();
    await choose("demo-v207");
    button("Check unit").click();
    await until(() => root.textContent!.includes("answers on"));
    expect(root.textContent).toContain("Alesis SR-18");
    expect(root.querySelector('[title="product byte 0; the reply carried the SR-18 header"]')).not.toBeNull();
    expect(root.textContent).not.toContain("Akai XR20: untested on a unit");
  });

  it("an Akai XR20: detected, labelled untested, every step still offered", async () => {
    mount();
    await choose("demo-xr20");
    button("Check unit").click();
    await until(() => root.textContent!.includes("answers on"));
    expect(root.textContent).toContain("✓ The XR20 answers on");
    expect(root.querySelector('[title="monitor 1,77"]')).not.toBeNull();
    expect(root.querySelector('[title="product byte 1; the reply carried the XR20 header"]')).not.toBeNull();
    expect(root.querySelector("header .status")!.textContent).toBe("XR20 on V2.07 ✓");
    expect(root.querySelector("header .status")!.getAttribute("title")).toContain("Akai XR20");
    expect(root.querySelector("main .note.xr20")!.textContent).toContain("Akai XR20: untested on a unit.");
    expect(root.textContent).not.toContain("Refused");
    for (const step of ["2 Firmware", "3 ROM backup", "4 Banks", "Library", "Restore", "Recovery"]) {
      expect(button(step).disabled).toBe(false);
    }
    // another unit forgets it
    await choose("demo-v207");
    expect(root.querySelector("main .note.xr20")).toBeNull();
  });

  it("stock with THRU on: silence after 3 tries, then the cable test sees one echo", async () => {
    mount();
    await choose("demo-stock-thru");
    button("Check unit").click();
    await until(() => root.textContent!.includes("came back"), 6000);
    expect(root.textContent).toContain("tried 3 times");
    expect(root.textContent).toContain("came back 1 time ✓");
    expect(root.textContent).toContain("The cable is OK, so the unit runs stock firmware");
    expect(root.textContent).toContain("hold SYSTEM SETUP");
  });

  it("error reply", async () => {
    mount();
    await choose("demo-error");
    button("Check unit").click();
    await until(() => root.textContent!.includes("answered the check with an error"));
    expect(root.querySelector('[title="refused op 0"]')).not.toBeNull();
    expect(button("Check again").disabled).toBe(false);
  });

  it("captures a user-memory dump from the demo unit", async () => {
    mount();
    await choose("demo-v207");
    button("Capture a user-memory backup").click();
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
