/** Everything that goes on in the page, once for the page. */
import { Asking } from "jtx-panel-kit/core/asking";
import type { Model } from "../model";
import { DemoSound } from "../sim/padsound";
import { Backup } from "./backup";
import { DrumSets } from "./drumset";
import { FactorySounds } from "./factory";
import { Files } from "./files";
import { Sector, Took } from "./firmware";
import { Sounds } from "./library";
import { StockSounds } from "./stock";
import { Capture, RestoreUser } from "./user";

export class Tasks {
  readonly files: Files;
  readonly backup: Backup;
  readonly capture: Capture;
  readonly restore: RestoreUser;
  readonly factory: FactorySounds;
  readonly drumsets: DrumSets;
  readonly sounds: Sounds;
  readonly stock: StockSounds;
  readonly took: Took;
  readonly sector: Sector;
  readonly asking: Asking;
  /** what the Demo unit's pads play */
  demoSound: DemoSound;

  constructor(readonly m: Model) {
    this.files = new Files(m);
    this.backup = new Backup(this.files);
    this.capture = new Capture(m);
    this.restore = new RestoreUser(this.capture);
    this.factory = new FactorySounds(this.files);
    this.drumsets = new DrumSets(this.files, this.capture);
    this.sounds = new Sounds(m).listen();
    this.stock = new StockSounds(this.files);
    this.took = new Took(m);
    this.sector = new Sector(this.files);
    this.asking = new Asking(() => m.tell());
    this.demoSound = new DemoSound(m.stores);
    void m.ready.then(() => void (this.demoSound = new DemoSound(m.stores)));
    this.files.begin();
  }
}
