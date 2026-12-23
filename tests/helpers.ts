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
