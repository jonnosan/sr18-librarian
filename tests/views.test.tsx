// @vitest-environment happy-dom
/** The page as its owner sees it: the frame, the panel, the sounds, the log and Help. What goes to the unit is held to version 1 in tests/golden. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAIMS, KEY_CLAIMS } from "../src/claims";
import { DEMOS } from "../src/demo";
import { KEYS_ON_PANEL, PADS, REFUSED_ON_PANEL } from "../src/panel/layout";
import { NARROW, WIDE } from "../src/panel/drawing";
import { IDLE } from "../src/write/keys";
import { KEYS } from "../src/write/stub";
import { CREDITS } from "../src/views/Help";
import { TROUBLES } from "../src/views/Firmware";
import { isRegular, pass, until } from "./cable";
import { PING, cable } from "./pages";
import { backedUp, begin, finish, open } from "./drive";

beforeEach(begin);
afterEach(finish);
const K = KEYS as Record<string, number>;
const idle = (m: { demoNow: { sim: { ram: Uint8Array } } | null }) => [...m.demoNow!.sim.ram.slice(IDLE, IDLE + 6)];
const FREE = [255, 255, 255, 255, 255, 255];

describe("the frame", () => {
  it("three ways in, every tab without a unit, and the unit and its firmware on every tab with one", async () => {
    const p = open();
    await p.has("#card-mine");
    expect([...p.root.querySelectorAll(".three > section")].map((e) => e.id)).toEqual(["card-mine", "card-stock", "card-demo"]);
    for (const id of ["panel", "sounds", "drumsets", "backup", "firmware", "log", "help"]) { await p.tab(id); expect(p.text().length).toBeGreaterThan(60); expect(p.text("#status")).toBe("Not connected"); }
    await p.tab("start");
    await p.demo();
    expect(location.hash).toBe("#panel");
    for (const id of ["start", "panel", "sounds", "drumsets", "backup", "firmware", "log", "help"]) { await p.tab(id); expect(p.text("#status")).toBe("Demo unit A · Alesis SR-18 on V2.07"); expect(p.text("footer")).toContain("Report a bug"); }
  });
  it("without Web MIDI: it is said, the demo unit comes first, and the steps can only be practised", async () => {
    Object.defineProperty(navigator, "requestMIDIAccess", { value: undefined, configurable: true });
    const p = open();
    expect(p.text("#cant")).toMatch(/MIDI/);
    expect(p.root.querySelector(".three > section")!.id).toBe("card-demo");
    expect(p.$<HTMLButtonElement>("#mine")!.disabled).toBe(true);
    await p.click("#stock");
    expect(p.m.install.practice).toBe(true);
    expect(p.$<HTMLButtonElement>("#fw-mine")!.disabled).toBe(true);
  });
  it("the addresses of the page before this one: each leads to its tab, also a part of Help", async () => {
    for (const [hash, tab] of [["#panel", "panel"], ["#sounds", "sounds"], ["#drumsets", "drumsets"], ["#backup", "backup"], ["#firmware", "firmware"], ["#log", "log"], ["#help", "help"], ["#help-credits", "help"], ["#help-privacy", "help"], ["", "start"]] as const) {
      const p = open({ at: `/${hash}` });
      await pass(30);
      expect([hash, p.$("nav [aria-selected=true]")!.id]).toEqual([hash, `tab-${tab}`]);
      if (hash.includes("-")) expect(p.$(hash)).toBeTruthy();
      p.end();
    }
  });
  it("the five demo units: one on its original firmware leads to the steps, an error or an XR20 is told apart", async () => {
    const p = open();
    const start = async (id: string) => { await p.tab("start"); await p.type("#demo-kinds", id, "change"); await p.click("#demo-this"); };
    expect([...p.root.querySelectorAll("#demo-kinds option")].length).toBe(DEMOS.length);
    await start("demo-stock-thru");
    expect(p.$("nav [aria-selected=true]")!.id).toBe("tab-firmware");
    expect(p.m.install.practice).toBe(true);
    await p.tab("panel");
    await until(() => p.m.gaveUp, "it says nothing");
    await p.click("#cable-test"); 
    await p.says("#cable-result", "came back once");
    await start("demo-error");
    await p.has("#strange");
    expect(p.text("#strange")).toContain("answers with an error");
    await start("demo-xr20");
    await p.has(".xr20");
    expect(p.text(".xr20")).toContain("untested");
    expect(p.text("#status")).toContain("Akai XR20 on V2.07");
    await start("demo-v207");
    await p.has("#channels");
    expect(p.$(".xr20")).toBeNull();
  });
});

describe("a real unit", () => {
  it("no port is chosen for its owner; one that says nothing is asked three times, and again on the button", async () => {
    const c = cable({ os: "1.02" }), p = open({ cable: c });
    await p.click("#mine");
    await p.has("#trouble");
    expect(c.sent).toEqual([]);
    await p.type("#port-output", "out1", "change");
    await p.type("#port-input", "in1", "change");
    await p.says("#trouble", "asked three times");
    expect(p.root.querySelectorAll("#trouble li").length).toBeGreaterThan(3);
    await pass(60_000);
    expect(c.sent.map((s) => s.hex)).toEqual([PING, PING, PING]);
    await p.click("#ask-again");
    await pass(10_000);
    expect(c.sent.length).toBe(6);
  });
  it("unplugged: said on every tab, nothing else is chosen, and it goes on by itself", async () => {
    const c = cable(), p = open({ cable: c });
    await p.mine();
    await p.tab("backup");
    c.unplug();
    await p.says("#trouble-away", "unplugged");
    await p.tab("panel");
    await p.says("#trouble", "goes back to the same port");
    c.plug();
    await p.has("#channels");
    expect(p.m.link.ports!.chosen.input?.id).toBe("in1");
  });
  it("another build: said, nothing but the ping goes out, and the Firmware tab is offered", async () => {
    const c = cable({ pingPayload: [2, 9] }), p = open({ cable: c });
    await p.connect();
    await p.has("#strange");
    for (const id of ["sounds", "drumsets", "backup", "firmware", "help"]) await p.tab(id);
    await pass(20_000);
    expect(new Set(c.sent.map((s) => s.hex))).toEqual(new Set([PING]));
    await p.tab("backup");
    expect(p.$<HTMLButtonElement>("#backup-start")!.disabled).toBe(true);
    expect(p.text("#rom-backup")).toContain("a firmware that this page doesn't know");
  });
});

describe("the panel", () => {
  it("every key and pad is drawn once in both drawings, inside the panel, and none over another", () => {
    const codes = [...KEYS_ON_PANEL, ...PADS].map((k) => k.code).sort((a, b) => a - b);
    expect(codes).toEqual(Array.from({ length: 48 }, (_, i) => i + 1));
    for (const d of [WIDE, NARROW]) {
      const keys = d.data.controls.flatMap((c) => (c.kind === "key" ? [c] : []));
      expect(keys.map((k) => k.code).sort((a, b) => a - b)).toEqual(codes);
      for (const k of keys) { expect(k.x - k.w / 2).toBeGreaterThan(0); expect(k.x + k.w / 2).toBeLessThan(d.w); expect(k.y + k.h / 2).toBeLessThan(d.h); }
      for (const a of keys) for (const b of keys) if (a.code < b.code) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 0.01 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2 - 0.01, `${a.name} and ${b.name}`).toBe(true);
    }
    // on a phone of 390 pixels one unit is about one: keys that a finger can hit
    for (const k of NARROW.data.controls) if (k.kind === "key") { expect(k.h, k.name!).toBeGreaterThan(40); expect(k.w, k.name!).toBeGreaterThan(28); }
  });
  it("a key is down as long as it is held; PLAY and STOP say whether the unit followed; RECORD SETUP is never sent", async () => {
    const p = open();
    await p.demo();
    const { sim } = p.m.demoNow!;
    await p.pointer(p.key(K.PAD1!), "pointerdown");
    expect(idle(p.m)).not.toEqual(FREE);
    expect(p.key(K.PAD1!).getAttribute("class")).toContain("down");
    await p.pointer(p.key(K.PAD1!), "pointerup");
    expect(idle(p.m)).toEqual(FREE);
    await p.press(K.PLAY!);
    await p.says("#recent", "the unit is playing");
    expect(p.text("#screen-words")).toContain("playing");
    expect(p.$("#light-tempo")!.getAttribute("class")).toContain("pulse");
    await p.press(K.STOP!);
    await p.says("#recent", "the unit stopped");
    const before = sim.keyEvents.length;
    for (const code of REFUSED_ON_PANEL) { expect(p.key(code).getAttribute("aria-disabled")).toBe("true"); await p.press(code); }
    expect(sim.keyEvents.length).toBe(before);
  });
  it("holding: Shift, the Latch switch, MUTE with DRUM, TAP with the dial; let go by the button, Escape, STOP and the tab", async () => {
    const p = open();
    await p.demo();
    const held = () => p.text("#held"), hold = async () => { await p.press(K.MUTE!, true); expect(held()).toContain("Held: MUTE"); expect(idle(p.m)).not.toEqual(FREE); };
    const free = async () => { await pass(400); expect(idle(p.m)).toEqual(FREE); };
    await hold();
    await p.press(K.DRUM!);
    await p.says("#screen-words", "DRUMS flashing (drums muted)");
    await p.press(K.MUTE!);
    await free();
    await hold(); await p.click("#release"); await free();
    await hold(); dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); await free();
    await hold(); await p.press(K.STOP!); await free();
    await hold(); await p.tab("log"); await free();
    await p.tab("panel");
    await p.click("#latch");
    await p.press(K.PAD2!);
    await p.says("#key-note", "was pressed, not held");
    await p.press(K.TAP!);
    expect(held()).toContain("the dial changes the tempo");
    const dial = p.$("aside.face .wheel")!;
    for (let i = 0; i < 2; i++) dial.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    await p.says("#screen-words", "tempo 122");
    await p.click("#let-go");
    await free();
  });
  it("the strip on the other tabs: the screen in words, and REC, PLAY and STOP; nothing of it while a job runs", async () => {
    const p = open();
    await p.demo();
    await p.tab("sounds");
    expect(p.text("#strip")).toContain("Rock 1 · pattern 00 · tempo 120 · stopped");
    await p.pointer(p.$("#strip-play")!, "pointerdown"); await p.pointer(p.$("#strip-play")!, "pointerup");
    await p.says("#strip", "playing");
    await p.pointer(p.$("#strip-stop")!, "pointerdown"); await p.pointer(p.$("#strip-stop")!, "pointerup");
    await p.says("#strip", "stopped");
    await p.tab("backup");
    await p.click("#backup-start");
    await p.says("#backup-state", "sector");
    await p.tab("help");
    await p.says("#job", "being backed up");
    expect(p.$<HTMLButtonElement>("#strip-play")!.disabled).toBe(true);
    await p.click("#job button");
    await p.click("#backup-pause");
    await p.says("#backup-end", "Paused");
  });
  it("the MIDI channels: read, one changed and read back; after five the unit has to be switched off", async () => {
    const p = open();
    await p.demo();
    const value = (l: string) => p.$<HTMLSelectElement>(`#channel-${l}`)!.value;
    await until(() => value("bass") === "1", "the channels");
    expect([value("drums"), value("perc")]).toEqual(["10", "10"]);
    for (const ch of ["11", "12", "13", "14"]) { await p.type("#channel-perc", ch, "change"); await p.says("#channels-said", `PERC on ${ch}`); }
    await p.type("#channel-perc", "0", "change");
    await p.says("#channels-said", "PERC on OMNI");
    await p.has("#channels-full");
    expect(p.$<HTMLSelectElement>("#channel-perc")!.disabled).toBe(true);
    p.m.demoNow!.sim.powerCycle();
    await p.click("#channels-off");
    await until(() => p.$("#channel-perc") !== null && value("perc") === "10" && !p.$<HTMLSelectElement>("#channel-perc")!.disabled, "the saved channels");
  });
  it("the demo unit's pads say what they play", async () => {
    const p = open({ stores: await backedUp() });
    await p.demo();
    await p.says("#demo-sound", "from the ROM backup “Demo unit”");
    await p.press(K.PAD1!);
    await p.says("#demo-sound", "Last: pad 1 on DRUMS");
    p.end();
    const q = open({ at: "/" });
    await q.demo();
    await q.says("#demo-sound", "short click");
  });
});

describe("the sounds", () => {
  it("from the backup and from the unit: the lists, finding, saving; not while the unit plays", async () => {
    const p = open({ stores: await backedUp() }), saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await p.tab("sounds");
    await p.click("#sounds-open");
    await p.has("#list-kits");
    expect(p.text("#list-samples")).toBe("Samples 14");
    const rows = () => p.root.querySelectorAll("main tbody tr").length, all = rows();
    await p.type("#sounds-filter", "kik");
    expect(rows()).toBeGreaterThan(0);
    expect(rows()).toBeLessThan(all);
    await p.click("#sounds-table");
    await until(() => saved.length > 0, "the table");
    await p.click("#list-samples");
    await p.click("main tbody td.acts button:last-child");
    await until(() => saved.length > 1, "a WAV");
    expect(saved[0]).toBe("sr18-sounds.tsv");
    expect(saved[1]).toMatch(/\.wav$/);
    await p.click("#sounds-close");
    await p.tab("start"); await p.demo(); await p.tab("sounds");
    p.m.demoNow!.sim.setRunning(true);
    await p.click("#sounds-read");
    await p.has(".playing");
    await p.click("#press-stop");
    await pass(600);
    await p.click("#sounds-read");
    await p.has("#list-kits");
    expect(p.text()).toContain("read live");
  });
  it("no backup: the way to make one; half a backup: said", async () => {
    const p = open();
    await p.tab("sounds");
    await p.has("#sounds-none");
    p.end();
    const q = open({ stores: await backedUp(undefined, "Demo unit", { banks: 1 }) });
    await q.tab("sounds");
    await q.click("#sounds-open");
    await q.says("#sounds-why", "does not reach that far");
  });
});

describe("the log and Help", () => {
  it("the log has every message in words, and what is copied says the version, the firmware and no port", async () => {
    const c = cable(), p = open({ cable: c }), copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => void copied.push(s) }, configurable: true });
    await p.mine();
    await p.press(K.PAD1!);
    await p.tab("log");
    await p.has(".log li");
    expect(p.text(".log")).not.toMatch(/unknown/i);
    expect(c.sent.some((s) => isRegular(s.hex))).toBe(true);
    await p.click("#log-copy");
    expect(copied[0]!.split("\n")[0]).toMatch(/^SR-18 Librarian .+; V2\.07, Alesis SR-18$/);
    expect(copied[0]).not.toContain("Interface");
  });
  it("Help: every section, every claim, every key, every failure of an install, the credits, and what the page keeps", async () => {
    const p = open({ at: "/#help" });
    await p.has("#help-privacy");
    for (const id of ["start", "controls", "v207", "firmware", "limits", "tried", "nothing", "more", "credits", "privacy"]) expect(p.$(`h2#help-${id}`), id).toBeTruthy();
    const said = p.text();
    for (const c of [...Object.values(CLAIMS), ...Object.values(KEY_CLAIMS)]) { expect(said).toContain(c.part); expect(said).toContain(c.how); }
    for (const [see] of TROUBLES) expect(said).toContain(see);
    for (const c of CREDITS) expect(said).toContain(c.name);
    // the untried ones are in sight, the rest is folded
    expect(p.root.querySelectorAll("#help-tried ~ .scroll:not(details .scroll) table.claims tr").length).toBe(1 + Object.values(CLAIMS).filter((c) => !c.unit).length);
    for (const what of ["ROM backup (32 MB)", "names of the two MIDI ports", "how many MIDI channel changes", "when its sounds were changed", "which install step", "The firmware file isn't kept"]) expect(p.text("#help-privacy + ul")).toContain(what);
  });
});
