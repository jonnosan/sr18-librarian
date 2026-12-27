/** What the page does over a while, kept apart from its drawing: a backup or a write goes on whichever tab is shown, and a view that comes back finds it as
 *  it stands. Each of these holds the state of one part of the page and calls src/jobs; it draws nothing. */
import { Topics } from "jtx-panel-kit/core/topics";
import type { Model } from "../model";

export interface Said { text: string; bad: boolean }
/** `S`: the class itself, for `set`. */
export abstract class Task<S> {
  private readonly ears = new Topics<"state">();
  constructor(readonly m: Model) {}
  readonly on = (fn: () => void) => this.ears.on("state", fn);
  tell(): void {
    this.ears.tell("state");
  }
  /** Change something, and have it drawn. */
  set(v: Partial<S>): void {
    Object.assign(this, v);
    this.tell();
  }
  /** The unit is there, this tab's, and nothing long runs on it. */
  protected get free() {
    return !!this.m.place && !this.m.link.holds;
  }
}
/** The connection of now, for what belongs to it: another object once the port went, another was chosen, or the unit was let go of. */
export class Connection {
  private now: object | null = null;
  private stamp = {};
  constructor(private readonly m: Model, private readonly changed: () => void) {
    m.on("state", () => this.look());
    this.look();
  }
  private look() {
    const { unit, link } = this.m, there = this.m.place && (!link.ports || link.ports.link === "open") ? unit : null;
    if (there === this.now) return;
    this.now = there;
    this.stamp = {};
    this.changed();
  }
  get id(): object {
    return this.stamp;
  }
}
