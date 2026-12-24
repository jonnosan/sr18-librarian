// @vitest-environment happy-dom
/**
 * A SEND OUT capture holds the unit's lock while it listens: no backup, write, recovery or firmware send (on this tab
 * or another) starts beside it, and it lets go when it stops.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { CaptureCard, capturing } from "../src/ui/CaptureCard";
import { withUnitLock } from "../src/ui/guards";
import { demoConnection, resetDemos } from "../src/ui/connection";

/** Web Locks, enough for one exclusive lock and ifAvailable. */
function fakeLocks() {
  const held = new Set<string>();
  const waiting: (() => void)[] = [];
  return {
    async request(name: string, a: unknown, b?: unknown) {
      const opts = (typeof a === "function" ? {} : a) as { ifAvailable?: boolean; signal?: AbortSignal };
      const cb = (typeof a === "function" ? a : b) as (lock: unknown) => Promise<unknown>;
      if (held.has(name)) {
        if (opts.ifAvailable) return cb(null);
        await new Promise<void>((res, rej) => {
          waiting.push(res);
          opts.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })));
        });
      }
      held.add(name);
      try {
        return await cb({ name });
      } finally {
        held.delete(name);
        waiting.shift()?.();
      }
    },
  };
}

let root: HTMLElement;
const nav = globalThis.navigator as unknown as { locks?: unknown };
let before: unknown;
beforeEach(() => {
  resetDemos();
  before = nav.locks;
  Object.defineProperty(globalThis.navigator, "locks", { value: fakeLocks(), configurable: true });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  render(null, root);
  root.remove();
  Object.defineProperty(globalThis.navigator, "locks", { value: before, configurable: true });
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const button = (t: string) => [...root.querySelectorAll("button")].find((b) => b.textContent!.includes(t)) as HTMLButtonElement;

describe("a listening capture", () => {
  it("holds the unit: another step is refused until it stops", async () => {
    render(<CaptureCard conn={demoConnection("demo-v207")} />, root);
    button("Save your patterns & songs").click();
    await pause(50);
    expect(capturing.on).toBe(true);
    expect(await withUnitLock(async () => "ran", 0)).toBe("busy");
    button("Stop listening").click();
    await pause(20);
    expect(capturing.on).toBe(false);
    expect(await withUnitLock(async () => "ran", 0)).toBe("ran");
  });

  it("doesn't start while another step holds the unit, and says so", async () => {
    let free!: () => void;
    const holding = withUnitLock(() => new Promise<void>((r) => (free = r)), 0);
    await pause(10);
    render(<CaptureCard conn={demoConnection("demo-v207")} />, root);
    button("Save your patterns & songs").click();
    await pause(700);
    expect(capturing.on).toBe(false);
    expect(root.textContent).toContain("another step of this page (or another tab) is using the unit");
    free();
    await holding;
  });

  it("a connection that changes while it waits for the lock: nothing starts, no lock kept", async () => {
    let free!: () => void;
    const holding = withUnitLock(() => new Promise<void>((r) => (free = r)), 0);
    await pause(10);
    render(<CaptureCard conn={demoConnection("demo-v207")} />, root);
    button("Save your patterns & songs").click();
    await pause(100);
    render(<CaptureCard conn={demoConnection("demo-stock")} />, root); // Change unit while start() waited
    await pause(20);
    free();
    await holding;
    await pause(700);
    expect(capturing.on).toBe(false);
    expect(await withUnitLock(async () => "ran", 0)).toBe("ran");
  });
});
