/**
 * Every claim the page makes about what a real unit does, in one list, and whether it has been tried on a unit
 * (through this page, or through jtx-remote whose code this page ports). The Demo unit never counts.
 *
 * Marking a claim tested here (a date and how) takes its "untested" tag off everywhere at once: every tag on the
 * page is `<Untested claim="id" />` (src/ui/Untested.tsx), and Help's "Tried on a unit" lists every claim.
 * Record only what was seen on a unit: never mark a claim tested from the simulator or the firmware's code.
 *
 * Nothing here sends anything: it is labels only. `TESTED_KEYS` and `LATCH_TESTED` are derived from the claims
 * (re-exported where they always lived: src/write/stub.ts and src/ui/panelLayout.ts).
 */

export interface Tried {
  /** When it was seen on a unit, YYYY-MM-DD. */
  date: string;
  /** What was done and what the unit did. */
  how: string;
}

export interface Claim {
  /** Short and stable: tags and tests name it. */
  id: string;
  /** The claim in plain words, for a tag's title and the Help page. */
  what: string;
  tested?: Tried;
}

/**
 * The panel's keys by code, as printed (the firmware's key numbers: src/write/stub.ts KEYS). 9, RECORD SETUP, is not
 * here: it is refused (it froze a unit twice), so it is never sent and makes no claim.
 */
export const KEY_CLAIM_NAMES: ReadonlyMap<number, string> = new Map([
  [1, "PRESET/USER"], [2, "PATTERN/SONG"], [3, "Number 1"], [4, "Number 2"], [5, "Number 3"], [6, "Number 4"],
  [7, "Number 5"], [8, "DEC"], [10, "DRUM SET"], [11, "Number 6"], [12, "Number 7"], [13, "Number 8"],
  [14, "Number 9"], [15, "Number 0"], [16, "INC"], [17, "EFFECTS"], [18, "ERASE"], [19, "PLAY (PAUSE)"],
  [20, "STOP"], [21, "A"], [22, "B"], [23, "FILL"], [24, "SAVE/COPY"], [25, "SYSTEM SETUP"], [26, "PAGE up"],
  [27, "Pad 7 Tom 1"], [28, "Pad 8 Tom 2"], [29, "Pad 9 Tom 3"], [30, "Pad 10 Crash"], [31, "Pad 11 Ride"],
  [32, "Pad 12 Bell"], [33, "STEP EDIT"], [34, "PAGE down"], [35, "Pad 1 Kick"], [36, "Pad 2 Snare 1"],
  [37, "Pad 3 Snare 2"], [38, "Pad 4 HiHat"], [39, "Pad 5 HiHat"], [40, "Pad 6 HiHat"], [41, "REC (ENTER)"],
  [42, "TAP TEMPO"], [43, "DRUM"], [44, "PERC"], [45, "BASS"], [46, "PATTERN PLAY"], [47, "ROLL"], [48, "MUTE"],
]);

/** The keys that may be held from the page (src/ui/panelLayout.ts LATCHABLE), by code. */
export const LATCH_CLAIM_NAMES: ReadonlyMap<number, string> = new Map([
  [48, "MUTE"], [42, "TAP TEMPO"], [47, "ROLL"], [18, "ERASE"], [41, "REC"], [2, "PATTERN/SONG"], [23, "FILL"],
]);

const PRESSED = "tried on a unit";
/** How each key was tried, where it was. */
const KEYS_TRIED: ReadonlyMap<number, Tried> = new Map([
  [2, { date: "2026-12-23", how: PRESSED }],
  [10, { date: "2026-12-23", how: PRESSED }],
  [17, { date: "2026-12-23", how: PRESSED }],
  [18, { date: "2026-12-23", how: PRESSED }],
  [
    19,
    {
      date: "2026-12-23",
      how: "pressed while playing, it paused the unit; it has started a stopped unit (a pattern after a fresh boot, and a stopped song, which it continued)",
    },
  ],
  [24, { date: "2026-12-23", how: PRESSED }],
  [25, { date: "2026-12-23", how: PRESSED }],
  [41, { date: "2026-12-23", how: PRESSED }],
  [43, { date: "2026-12-23", how: "pressed while MUTE was held from the page: the drum mute toggled" }],
  [
    48,
    {
      date: "2026-12-23",
      how: "held from the page (its held bit set), and held while DRUM was pressed: the drum mute toggled; every key byte put back",
    },
  ],
]);

const LATCH_TRIED: ReadonlyMap<number, Tried> = new Map([
  [48, { date: "2026-12-23", how: "MUTE held from the page, then DRUM pressed: the drum mute toggled" }],
]);

/** Everything that is not one key. */
const OTHER_CLAIMS: readonly Claim[] = [
  { id: "midi.permission", what: "Firefox's Web MIDI, which it keeps behind a site permission" },
  { id: "cable.thru-test", what: "The cable test: one harmless SysEx that the SR-18 echoes back while its MIDI THRU is on" },
  { id: "xr20", what: "An Akai XR20: recognised by its product byte, and every step of this page on it" },
  {
    id: "firmware.install-browser",
    what: "Putting V2.07 on a stock unit from the browser: built from Alesis' 1.02 update file and sent through Download Ready",
  },
  { id: "firmware.revert", what: "Going back to stock 1.02 from the browser" },
  { id: "recovery.browser", what: "A recovery from the browser: one sound-ROM sector rebuilt through Download Ready" },
  {
    id: "loader.long-gaps",
    what: "Whether the boot loader minds long gaps between messages, when the browser slows a tab in the background",
  },
  { id: "backup.sector-hash", what: "The factory-sound backup's check of each sector against the unit's own hash" },
  { id: "backup.rate-hours", what: "The factory-sound backup's rate over hours in a browser tab" },
  { id: "capture.send-out", what: "Capturing a user-memory backup (the unit's SEND OUT MIDI) in the browser" },
  {
    id: "capture.header-version",
    what: "What a V2.07 unit names in a SEND OUT MIDI dump's header (seen only from V1.02: its firmware and boot versions)",
  },
  {
    id: "restore.user-memory",
    what: "Restoring patterns, songs and Drum Sets (user memory) from a captured backup, with its checks before the write",
  },
  { id: "stub.v2", what: "Flash writer v2: absolute offsets, the bank selected by the writer itself with interrupts off" },
  {
    id: "stub.gap-place",
    what: "The flash writers at their current place in RAM (moved out of the app's data block on 23 Dec 2026)",
    tested: {
      date: "2026-12-23",
      how: "v1 at 0x1FD000 and v2 at 0x1FC000 loaded and run on a unit: 256 KB staged through v1 and 32 KB through v2, each checked by the unit's hash; all 252 sound-ROM sectors hashed by both, equal sector for sector; one sector read through each, equal byte for byte (no erase or program run)",
    },
  },
  { id: "bank.stereo-or-rate", what: "Stereo WAVs, or rates other than 22050 Hz, written to a pad as they are" },
  { id: "bank.plays-after-power-cycle", what: "A sample written from the browser playing after a power-cycle" },
  { id: "bank.minimal-image", what: "A Drum Set written without its user pattern and song (the minimal image)" },
  { id: "bank.empty-pad-level", what: "A written Drum Set's empty pads at level 0" },
  {
    id: "soundrom.other-versions",
    what: "Sound-ROM versions other than SOUNDROM V1.06d (the one the built-in factory table is from)",
  },
  {
    id: "display.indicators",
    what:
      "The screen's indicators and the lights, read from where the firmware keeps them (found off line in its code). " +
      "Which word each indicator is on the glass is inferred (REVERB? and EQ/COMP? are guesses), and so is their layout here",
  },
  { id: "display.chars-past-16", what: "How the unit lays out the screen's characters past the 16th" },
  {
    id: "display.tempo-light",
    what: "The TEMPO light, drawn pulsing once a beat at the tempo the screen shows (its own pulses are too short to read)",
  },
  { id: "lcd.field1-line", what: "The screen's field 1 drawn on a second line under field 0 (not checked against the glass)" },
  { id: "pads.light", what: "Whether, and when, the pads light up on an SR-18" },
  { id: "hihat.meanings", what: "Which hi-hat sound each cymbal picture on pads 4-6 means (the manual doesn't say)" },
  { id: "page-keys.mapping", what: "Which PAGE key is up and which is down (inferred from the manual)" },
  { id: "dial.inc-dec", what: "The VALUE / TEMPO dial from the page: each step one press of INC or DEC" },
  { id: "play.song-from-top", what: "PLAY (PAUSE) from the page starting a song from its top" },
  {
    id: "keys.idle-bytes",
    what: "Keys other than MUTE and DRUM pressed the way this page presses them (through the unit's idle key bytes)",
  },
];

/** Every claim: the keys (key:N), the held keys (latch:N), then the rest. */
export const CLAIMS: readonly Claim[] = [
  ...[...KEY_CLAIM_NAMES].map(([code, name]): Claim => {
    const tested = KEYS_TRIED.get(code);
    return { id: `key:${code}`, what: `The ${name} key (code ${code}) pressed from the page`, ...(tested ? { tested } : {}) };
  }),
  ...[...LATCH_CLAIM_NAMES].map(([code, name]): Claim => {
    const tested = LATCH_TRIED.get(code);
    return { id: `latch:${code}`, what: `${name} held down from the page`, ...(tested ? { tested } : {}) };
  }),
  ...OTHER_CLAIMS,
];

export type ClaimId = `key:${number}` | `latch:${number}` | (typeof OTHER_CLAIMS)[number]["id"] | (string & {});

const BY_ID: ReadonlyMap<string, Claim> = new Map(CLAIMS.map((c) => [c.id, c]));

/** For tests only: a claim's state as if it had (true) or had not (false) been tried; null puts it back. */
const overrides = new Map<string, boolean>();
export function overrideTestedForTest(id: string, tested: boolean | null): void {
  if (tested === null) overrides.delete(id);
  else overrides.set(id, tested);
}

/** The claim with this id, or undefined (a test checks every id the page uses exists). */
export function claim(id: ClaimId): Claim | undefined {
  return BY_ID.get(id);
}

/** Whether the claim has been tried on a unit. An unknown id is untested. */
export function isTested(id: ClaimId): boolean {
  return overrides.get(id) ?? !!BY_ID.get(id)?.tested;
}

/** Key codes whose `key:N` claim is tested (fixed at load; the page's key marks read it). */
export const TESTED_KEYS: ReadonlySet<number> = new Set(
  [...KEY_CLAIM_NAMES.keys()].filter((code) => BY_ID.get(`key:${code}`)?.tested),
);

/** Key codes whose `latch:N` claim is tested: held from the page on a unit. */
export const LATCH_TESTED: ReadonlySet<number> = new Set(
  [...LATCH_CLAIM_NAMES.keys()].filter((code) => BY_ID.get(`latch:${code}`)?.tested),
);
