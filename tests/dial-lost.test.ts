/** One step of the dial, a PAGE key and a held key, with answers of the unit lost or late in every combination: nothing stays held. INC and DEC repeat while
 *  they are held, so one left so goes on changing whatever is on the unit's screen. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetDemos } from "../src/demo";
import { toHex } from "../src/core/wire";
import type { Model } from "../src/model";
import { IDLE } from "../src/write/keys";
import { KEYS } from "../src/write/stub";
import { type Cable, type Fault, finished, pass, pretendTime } from "./cable";
import { answered, browser, cable } from "./pages";

vi.setConfig({ testTimeout: 240_000 });
let m: Model | null = null;
beforeEach(() => { pretendTime(); browser(); resetDemos(); });
afterEach(() => { m?.stop(); vi.useRealTimers(); });
const idle = (c: Cable) => toHex(c.sim.ram.slice(IDLE, IDLE + 6)), FREE = "ffffffffffff";
const FAULTS: (Fault | undefined)[] = [undefined, "lost", "late"];

it.each([["a step of the dial", (x: Model) => x.keys!.turn(1)], ["a PAGE key", (x: Model) => x.keys!.press(KEYS.PAGE_RIGHT!)], ["MUTE", (x: Model) => x.keys!.press(KEYS.MUTE!)]] as const)("%s", async (_, press) => {
  const stuck: string[] = [];
  let runs = 0;
  for (let from = 0; from < 7; from++) for (const a of FAULTS.slice(1)) for (const b of FAULTS) for (const d of FAULTS) for (const e of FAULTS) {
    const c = cable();
    m = await answered(c);
    await pass(300);
    c.mark(Object.fromEntries([a, b, d, e].flatMap((f, i) => (f ? [[from + i, f]] : []))));
    press(m);
    await pass(9000);
    runs++;
    if (idle(c) !== FREE || m.keys!.layer.held.size) stuck.push(JSON.stringify([from, a, b, d, e]));
    m.stop();
    await pass(20);
  }
  expect(runs).toBe(378);
  expect(stuck).toEqual([]);
});

it("the third and fourth answer of a step lost: let go within a second; and by hand, and before a long job, if that failed as well", async () => {
  const c = cable();
  m = await answered(c);
  await pass(300);
  c.mark({ 2: "lost", 3: "lost" });
  m.keys!.turn(1);
  await pass(1000);
  expect(idle(c)).toBe(FREE);
  // left flipped with nobody to tell: whatever goes out next puts it back first
  for (const go of [() => m!.keys!.letGoOfEverything(), async () => m!.keys!.releaseAll("x"), () => m!.unit!.job("a long job", async () => void expect(idle(c)).toBe(FREE)), async () => m!.keys!.turn(-1)]) {
    const { layer } = m.keys!;
    m.setLive(false);
    await pass(300);
    await finished(m.unit!.run(() => layer.keyDown(KEYS.INC!, true, false)));
    expect(idle(c)).not.toBe(FREE);
    await finished(go());
    await pass(600);
    expect(idle(c)).toBe(FREE);
    expect(layer.held.size).toBe(0);
  }
});
