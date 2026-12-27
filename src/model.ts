/**
 * The page's one source of truth below its views: which unit, what its panel shows, the keys, where the backups are, and
 * what may be done now. The kit's UnitModel has the connection (ports chosen by the owner and remembered by name, one
 * tab at a time with taking over, the log); this adds what is the SR-18's.
 *
 * - **Reading the panel**: four peeks about three times a second (`readPanel`), as before version 2; none in a hidden tab,
 *   while a long job runs, while `live` is off, or while nobody answers.
 * - **A silent unit** gets three pings after connecting, and then none until the owner asks again (`askAgain`): it may be on
 *   stock firmware, or on its way into Download Ready, where a ping was never tried. One that has answered is asked every 3 s until it does again. After an
 *   install `expect` keeps asking for a minute.
 * - **Keys left held** when a port went are put back as soon as the same kind of unit answers, before anything else is sent.
 */
import type { DemoPort } from "jtx-panel-kit/core/link";
import type { MidiAccessLike } from "jtx-panel-kit/core/midi";
import { Poller } from "jtx-panel-kit/core/poller";
import type { Port } from "jtx-panel-kit/core/port";
import type { Session } from "jtx-panel-kit/core/session";
import { UnitModel } from "jtx-panel-kit/core/unit";
import { REPLY, parse } from "./core/wire";
import { buildOf, type Found } from "./core/builds";
import { describer } from "./core/meaning";
import type { SR18 } from "./core/monitor";
import { DEMOS, DEMO_LABEL, type DemoUnit, demoUnit } from "./demo";
import { FirmwareInstaller, type InstallNeeds } from "./install";
import { type CableResult, cableTest } from "./jobs/cable";
import type { Place } from "./jobs/job";
import { soundsChangedAt } from "./jobs/marks";
import { PanelKeys, type PanelRead, REFUSED } from "./panel/keys";
import { Recovery } from "./recovery";
import { openStores, safeLabel } from "./rom/files";
import { MemoryStores, type Stores } from "./rom/dumpstore";
import { Unit } from "./unit";
import type { Flipped } from "./write/keys";
import { readPanel } from "./write/panel";

/** Between two reads of the panel (ms); a read itself takes over a tenth of a second on a real unit, so about three a second. */
export const POLL_GAP_MS = 230;
/** A unit that stopped answering is asked again this often. */
export const RETRY_MS = 3000;
/** With `live` off, a unit that nothing was heard from for so long is asked whether it is there. */
export const WATCH_MS = 5000;
export const TRIES = 3;
/** After an update: how long to go on asking. */
export const EXPECT_MS = 60_000;

export type Topic = "face" | "files";
export class Model extends UnitModel<Topic> {
  unit: Unit | null = null;
  keys: PanelKeys | null = null;
  /** The panel as it was last read, or null: not on this connection yet. */
  face: PanelRead | null = null;
  readonly install: FirmwareInstaller;
  readonly recovery: Recovery;
  /** Set by the view: the sound ROM passed its check on this connection, or its owner got past it (jobs/stock.ts `stockGate`). A write since, or another
   *  unit, ends it */
  stockOk = false;
  /** Where the backups are; in memory until the browser's own place is open (`ready`). */
  stores: Stores = new MemoryStores();
  readonly ready: Promise<void>;

  private following = true;
  private demoId = (DEMOS[0] as (typeof DEMOS)[number]).id;
  private demoOn: DemoUnit | null = null;
  /** the Demo unit that an install was last practised on */
  practised: DemoUnit | null = null;
  private realLabel = "My SR-18";
  /** bytes left flipped in a unit whose port went, and whether it was a real one */
  private orphan: { real: boolean; flipped: Flipped } | null = null;
  /** three quick questions are under way */
  private asking = false;
  /** until when a unit that hasn't answered on this connection is asked again and again */
  private until = 0;
  private lastHeard = 0;

  constructor(o: { midi?: () => Promise<MidiAccessLike>; stores?: Stores; demoSpeed?: number } = {}) {
    super({ name: "sr18", describe: describer(), logBytes: 2048, midi: o.midi, ports: /SR-?18|XR-?20/i });
    this.ready = o.stores ? ((this.stores = o.stores), Promise.resolve()) : openStores().then((s) => ((this.stores = s), this.tell("files")));
    const needs: InstallNeeds = {
      link: () => this.link,
      demo: () => (this.practised = this.demoOn ?? demoUnit("demo-stock")),
      partHeld: () => this.recovery.needsOff,
      gate: () => this.stockOk && !soundsChangedAt({ label: this.realLabel }), // a write after the check marks the unit
      ...(o.demoSpeed ? { demoSpeed: o.demoSpeed } : {}),
    };
    this.install = new FirmwareInstaller(needs);
    this.install.tie(this.link);
    this.recovery = new Recovery(this.link, o.demoSpeed);
    globalThis.addEventListener?.("beforeunload", (e) => {
      if (this.keys && !this.keys.releaseAtOnce()) e.preventDefault(); // a key couldn't be let go: its owner can stay and press it
    });
    globalThis.document?.addEventListener?.("visibilitychange", () => this.tell());
  }

  // ---- the connection
  protected override sessionOver(port: Port): Session {
    const real = this.mode !== "demo";
    const unit: Unit = new Unit(port, {
      refused: new Map(Object.entries(REFUSED).map(([k, v]) => [Number(k), v])),
      heard: (a) => {
        if (a) this.lastHeard = performance.now();
        else (this.face = null), (this.stockOk = false);
        this.tell();
      },
      known: () => this.tell(),
      greet: (d) => this.putBack(d, real),
    });
    this.unit = unit;
    this.stockOk = false;
    this.until = 0; // here and not in `begin`: another tab may let go of the unit later than `expect` is called
    return unit.session as unknown as Session;
  }
  protected override begin(s: Session): () => void {
    const unit = this.unit as Unit, real = this.mode !== "demo";
    const keys = (this.keys = new PanelKeys(unit, (r) => this.saw(r)));
    const offs = [
      keys.subscribe(() => this.tell()),
      s.port.listen((m) => {
        const p = parse(m); // an echo of the page's own request (MIDI THRU on) is not the unit answering
        if (!p || p.op >= REPLY) this.lastHeard = performance.now();
      }),
      s.subscribe(({ phase }) => {
        if (phase === "checking") void this.askFirst(unit); // the ports are there, or there again
        if (phase !== "unplugged" && phase !== "closed") return;
        const flipped = keys.takeFlipped();
        if (flipped) this.orphan = { real, flipped };
      }),
    ];
    const poller = new Poller(s, [{ every: 1, job: (x) => unit.on(x, (d) => this.read(d)) }], { gapMs: POLL_GAP_MS, retryMs: RETRY_MS, paused: () => this.paused() });
    if (s.status.phase === "checking") void this.askFirst(unit);
    return () => {
      poller.stop();
      const flipped = keys.takeFlipped();
      if (flipped) this.orphan = { real, flipped };
      for (const off of offs) off();
      keys.dispose();
      this.keys = null;
      this.face = null;
    };
  }
  private async putBack(d: SR18, real: boolean) {
    const left = this.orphan;
    if (!left || left.real !== real || !this.keys) return;
    await this.keys.layer.putBack(left.flipped);
    this.orphan = null;
  }
  override letGo(): void {
    this.keys?.releaseAll();
  }
  override letGoAtOnce(): void {
    this.keys?.releaseAtOnce();
  }

  // ---- what answers
  override get firmware(): string | null {
    const a = this.unit?.session.answer;
    if (!a || !this.link.linked) return null;
    if (a.state === "error") return "it answers with an error";
    return buildOf(a)?.name ?? `a build this page doesn't know (monitor ${a.ver},${a.sig})`;
  }
  override get strange(): boolean {
    return !!this.unit?.strange;
  }
  get found(): Found | null {
    return this.unit?.found ?? null;
  }
  /** Its first questions went unanswered: nothing more is sent until its owner asks (`askAgain`). */
  get gaveUp(): boolean {
    return !!this.keys && !this.asking && this.unit?.session.status.phase === "silent" && !this.unit.session.answer && performance.now() >= this.until;
  }
  private async askFirst(unit: Unit): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    try {
      for (let i = 0; i < TRIES && this.unit === unit; i++) if (await unit.ask()) break;
    } catch {
      // the port went, or something holds the unit: whatever comes next asks again
    }
    this.asking = false;
    this.tell();
  }
  /** The owner's "Check again". */
  askAgain(): void {
    const s = this.unit?.session;
    if (s && !s.busy.holds("job") && s.status.phase !== "unplugged" && s.status.phase !== "closed") s.recheck();
  }
  /** The unit is starting (an update, a power cycle): it holds no key, and is asked for a minute who it is. */
  expect(ms = EXPECT_MS): void {
    this.keys?.forget();
    this.until = performance.now() + ms;
    this.askAgain();
  }
  /** Only for a silent unit, when its owner presses the button. Null: not now. */
  async testCable(): Promise<CableResult | null> {
    const s = this.unit?.session;
    if (!s || s.answer || s.status.phase === "unplugged" || s.busy.why || this.link.hushed) return null;
    const end = s.busy.begin("the cable is being tested", { all: true });
    try {
      await s.idle();
      return await cableTest(s.port);
    } finally {
      end();
    }
  }

  // ---- reading the panel
  get live(): boolean {
    return this.following;
  }
  setLive(on: boolean): void {
    this.following = on;
    this.tell();
  }
  private paused(): boolean {
    const s = this.unit?.session;
    if (!s || globalThis.document?.visibilityState === "hidden" || this.strange || s.busy.holds("polls")) return true;
    if (s.answer) return !this.following && s.status.phase === "ready" && performance.now() - this.lastHeard < WATCH_MS;
    return this.asking || performance.now() >= this.until;
  }
  private async read(d: SR18): Promise<void> {
    if (this.following) this.saw(await readPanel(d));
    else await d.pingState();
  }
  private saw(r: PanelRead) {
    this.face = r;
    this.lastHeard = performance.now();
    this.tell("face");
  }

  // ---- the Demo units
  /** The kit asks for one with our firmware or the maker's: the unit shown last if it is so, else A or C, put right. */
  protected override demoUnit(stock: boolean): DemoPort {
    let u = demoUnit(this.demoId);
    if (u.stock !== stock) {
      this.demoId = stock ? "demo-stock" : "demo-v207";
      u = demoUnit(this.demoId);
      u.become(stock);
    }
    return (this.demoOn = u);
  }
  /** Demo unit `id` (src/demo.ts `DEMOS`), as it was left. */
  startDemo(id = this.demoId): boolean {
    const was = this.demoId;
    this.demoId = id;
    if (this.demo(demoUnit(id).stock)) return true;
    this.demoId = was;
    return false;
  }
  /** The Demo unit the page is connected to, or null. */
  get demoNow(): DemoUnit | null {
    return this.mode === "demo" ? this.demoOn : null;
  }
  /** Off and on again, as its owner would; `hold` REC for Download Ready. */
  powerCycleDemo(hold: "REC" | null = null): void {
    const u = this.demoNow;
    if (!u) return;
    u.powerCycle(hold);
    this.stock = u.stock;
    this.expect(0);
  }

  // ---- the backups
  /** The name its backups are kept under. */
  get label(): string {
    return this.mode === "demo" ? DEMO_LABEL : this.realLabel;
  }
  setLabel(raw: string): void {
    this.realLabel = safeLabel(raw);
    this.stockOk = false;
    this.tell("files");
  }
  /** The unit and its files, for the jobs in src/jobs. Null: no unit is connected, or it isn't this tab's (yet). */
  get place(): Place | null {
    return this.unit && this.keys ? { unit: this.unit, demo: this.mode === "demo", sim: this.demoNow?.sim, stores: this.stores, label: this.label } : null;
  }
  /** What has the unit just now (jobs/backup.ts): neither its backup nor what lies beside it may be changed. */
  get holds(): string | null {
    return this.link.holds;
  }
  keepFiles(why: string): () => void {
    // the link: no other unit is connected; the session: no job begins, and the tab asks before it closes
    const link = this.link.hold(why), session = this.unit?.session.busy.begin(why, { controls: false, polls: false, job: true });
    return () => (session?.(), link());
  }
  /** This tab has the real unit, and with it the files (jobs/backup.ts). */
  get holdsFiles(): boolean {
    return this.mode === "unit" && !!this.keys;
  }
}
