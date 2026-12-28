/** The whole page mounted on a pretend clock, with a simulated unit at the end of a cable or a Demo unit, and a hand that clicks. */
import { render } from "preact";
import { vi } from "vitest";
import { Page } from "../src/app";
import { DEMO_LABEL, demoRom, resetDemos } from "../src/demo";
import { Model } from "../src/model";
import { BANK_BYTES, MemoryStores, SUMS, binName } from "../src/rom/dumpstore";
import { sumsText } from "../src/rom/sums";
import { Tasks } from "../src/tasks";
import { type Cable, pass, pretendTime, until } from "./cable";
import { browser } from "./pages";

let mounted: (() => void)[] = [];
export function begin() {
  pretendTime();
  browser();
  resetDemos();
  history.replaceState(null, "", "/");
  sessionStorage.clear();
  window.scrollTo = () => undefined;
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.setPointerCapture = proto.scrollIntoView = () => undefined;
}
export function finish() {
  for (const end of mounted.splice(0)) end();
  vi.useRealTimers();
}
/** A sound ROM of our own that isn't the Demo unit's: its backup may be written to a real unit. */
export const OURS = (() => { const r = Uint8Array.from(demoRom()); r[0x9fff0] = 0x12; return r; })();
/** A whole backup, or its last `banks`, under the name the page uses. */
export async function backedUp(rom: Uint8Array = demoRom(), label = DEMO_LABEL, o: { banks?: number; sums?: boolean } = {}): Promise<MemoryStores> {
  const stores = new MemoryStores(), store = stores.open(label), n = o.banks ?? 32;
  for (let b = 32 - n; b < 32; b++) {
    const bank = new Uint8Array(BANK_BYTES).fill(0xff);
    bank.set(rom.subarray(b * BANK_BYTES, (b + 1) * BANK_BYTES));
    await store.put(binName(b), bank);
  }
  if (n === 32 && o.sums !== false) await store.put(SUMS, new TextEncoder().encode(await sumsText(store)));
  return stores;
}
export function open(o: { stores?: MemoryStores; cable?: Cable; speed?: number; at?: string } = {}) {
  history.replaceState(null, "", o.at ?? "/");
  const m = new Model({ stores: o.stores ?? new MemoryStores(), demoSpeed: o.speed ?? 100, ...(o.cable ? { midi: async () => o.cable!.access as never } : {}) }), t = new Tasks(m), root = document.createElement("div");
  root.id = "app";
  document.body.append(root);
  render(<Page t={t} />, root);
  const end = () => { m.stop(); render(null, root); root.remove(); mounted = mounted.filter((x) => x !== end); };
  mounted.push(end);
  const $ = <E extends Element = HTMLElement>(sel: string) => root.querySelector(sel) as unknown as E | null;
  const text = (sel = "main") => $(sel)?.textContent ?? "";
  const where = () => ` | the page: ${text("nav [aria-selected=true]")}: ${text(".notice")} ${text().slice(0, 1500)}`;
  const has = (sel: string, what = sel) => until(() => !!$(sel), () => `${what}${where()}`, 400_000);
  const says = (sel: string, words: string | RegExp) => until(() => (typeof words === "string" ? text(sel).includes(words) : words.test(text(sel))), () => `${sel}: ${words}${where()}`, 400_000);
  const click = async (sel: string) => {
    await until(() => { const b = $<HTMLButtonElement>(sel); return !!b && !b.disabled; }, () => `${sel} to click${where()}`, 400_000);
    $(sel)!.click();
    await pass(30);
  };
  const type = async (sel: string, v: string, how = "input") => {
    await has(sel);
    const e = $<HTMLInputElement>(sel)!;
    e.value = v;
    e.dispatchEvent(new Event(how, { bubbles: true }));
    await pass(30);
  };
  const files = async (sel: string, ...given: [string, Uint8Array][]) => {
    await has(sel);
    const e = $<HTMLInputElement>(sel)!;
    Object.defineProperty(e, "files", { value: given.map(([n, b]) => new File([b as BlobPart], n)), configurable: true });
    e.dispatchEvent(new Event("change", { bubbles: true }));
    await pass(300);
  };
  const tab = (id: string) => click(`#tab-${id}`);
  const key = (code: number) => $<SVGElement>(`aside.face .panel [data-code='${code}']`)!;
  const pointer = async (e: Element, type: string, shiftKey = false) => { e.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { button: 0, pointerId: 1, shiftKey })); await pass(250); };
  const press = async (code: number, shift = false) => { await pointer(key(code), "pointerdown", shift); await pointer(key(code), "pointerup", shift); };
  const demo = async () => { await click("#demo"); await until(() => !!m.face, "the demo unit"); await pass(50); };
  const connect = async () => {
    await click("#mine");
    await type("#port-output", "out1", "change");
    await type("#port-input", "in1", "change");
  };
  const mine = async () => { await connect(); await until(() => !!m.face, () => `the unit${where()}`); await pass(50); };
  return { m, t, root, end, $, text, has, says, click, type, files, tab, key, pointer, press, demo, connect, mine };
}
export type Hand = ReturnType<typeof open>;
