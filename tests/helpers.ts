import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

export function vector<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(HERE, "..", "vectors", name), "utf8")) as T;
}

/** The generator's deterministic test bytes. */
export function pattern(spec: { n: number; mul: number; add: number }): Uint8Array {
  const out = new Uint8Array(spec.n);
  for (let i = 0; i < spec.n; i++) out[i] = (i * spec.mul + spec.add) & 0xff;
  return out;
}

/**
 * The page never picks a MIDI port: choose the in and out ports by id, as a user would. Waits for the selects to
 * offer them first.
 */
export async function choosePorts(root: HTMLElement, inId: string, outId: string): Promise<void> {
  const sel = (side: string) => root.querySelector(`select[aria-label='MIDI ${side}']`) as HTMLSelectElement | null;
  const end = Date.now() + 5000;
  while (![...(sel("in")?.options ?? [])].some((o) => o.value === inId) || ![...(sel("out")?.options ?? [])].some((o) => o.value === outId)) {
    if (Date.now() > end) throw new Error(`no ports ${inId}/${outId} offered; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  for (const [side, id] of [["in", inId], ["out", outId]] as const) {
    const s = sel(side) as HTMLSelectElement;
    s.value = id;
    s.dispatchEvent(new Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 0));
  }
}

async function waitFor(root: HTMLElement, cond: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/**
 * The start screen's demo way in: Demo unit `id` (A unless given; the others through "Other Demo units"), which is
 * checked by itself and opens the Panel tab. Waits until the check is over (`checked` false: only until the status
 * line is there).
 */
export async function enterDemo(root: HTMLElement, id = "demo-v207", checked = true): Promise<void> {
  await waitFor(root, () => !!root.querySelector(".start, header .status"));
  if (!root.querySelector(".start")) {
    (([...root.querySelectorAll("button")].find((b) => b.textContent === "Change unit")) as HTMLButtonElement).click();
    await waitFor(root, () => !!root.querySelector(".start"));
  }
  const sel = root.querySelector("select[aria-label='Demo unit']") as HTMLSelectElement;
  sel.value = id;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 0));
  const label = id === "demo-v207" ? "Try the demo unit" : "Try this one";
  ([...root.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement).click();
  const letter = id === "demo-v207" ? "A" : ({ "demo-stock-thru": "B", "demo-stock": "C", "demo-xr20": "D", "demo-error": "E" } as Record<string, string>)[id];
  await waitFor(root, () => !!root.querySelector("header .statusline")?.textContent?.includes(`Demo unit ${letter},`));
  if (checked) await waitFor(root, () => !/checking|not checked/.test(root.querySelector("header .status")!.textContent!) && !root.querySelector(".checkres .busy"), 10000);
}

/** A tab of the one tab bar, by its label ("Panel", "Backup & restore"). */
export function tab(root: HTMLElement, label: string): HTMLButtonElement {
  const b = [...root.querySelectorAll("nav.tabs-bar button")].find((x) => x.textContent === label);
  if (!b) throw new Error(`no tab "${label}" in: ${root.textContent}`);
  return b as HTMLButtonElement;
}

/** Click a tab and let the page draw it. */
export async function openTab(root: HTMLElement, label: string): Promise<void> {
  tab(root, label).click();
  await new Promise((r) => setTimeout(r, 40)); // the tab's effects run
}
