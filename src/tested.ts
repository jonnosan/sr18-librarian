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
  [1, "PRESET/USER"],
  [2, "PATTERN/SONG"],
  [3, "Number 1"],
  [4, "Number 2"],
  [5, "Number 3"],
  [6, "Number 4"],
  [7, "Number 5"],
  [8, "DEC"],
  [10, "DRUM SET"],
  [11, "Number 6"],
  [12, "Number 7"],
  [13, "Number 8"],
  [14, "Number 9"],
  [15, "Number 0"],
  [16, "INC"],
  [17, "EFFECTS"],
  [18, "ERASE"],
  [19, "PLAY (PAUSE)"],
  [20, "STOP"],
  [21, "A"],
  [22, "B"],
  [23, "FILL"],
  [24, "SAVE/COPY"],
  [25, "SYSTEM SETUP"],
  [26, "PAGE up"],
  [27, "Pad 7 Tom 1"],
  [28, "Pad 8 Tom 2"],
  [29, "Pad 9 Tom 3"],
  [30, "Pad 10 Crash"],
  [31, "Pad 11 Ride"],
  [32, "Pad 12 Bell"],
  [33, "STEP EDIT"],
  [34, "PAGE down"],
  [35, "Pad 1 Kick"],
  [36, "Pad 2 Snare 1"],
  [37, "Pad 3 Snare 2"],
  [38, "Pad 4 HiHat"],
  [39, "Pad 5 HiHat"],
  [40, "Pad 6 HiHat"],
  [41, "REC (ENTER)"],
  [42, "TAP TEMPO"],
  [43, "DRUM"],
  [44, "PERC"],
  [45, "BASS"],
  [46, "PATTERN PLAY"],
  [47, "ROLL"],
  [48, "MUTE"],
]);

/** The keys that may be held from the page (src/ui/panelLayout.ts LATCHABLE), by code. */
export const LATCH_CLAIM_NAMES: ReadonlyMap<number, string> = new Map([
  [48, "MUTE"],
  [42, "TAP TEMPO"],
  [47, "ROLL"],
  [18, "ERASE"],
  [41, "REC"],
  [2, "PATTERN/SONG"],
  [23, "FILL"],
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
  [
    43,
    {
      date: "2026-12-23",
      how: "pressed while MUTE was held from the page: the drum mute toggled",
    },
  ],
  [
    48,
    {
      date: "2026-12-23",
      how: "held from the page (its held bit set), and held while DRUM was pressed: the drum mute toggled; every key byte put back",
    },
  ],
  [
    1,
    {
      date: "2026-12-23",
      how: "pressed twice from the page: the pattern went to PRESET 00 (Rock 1) and back to USER 00; the PRESET / USER indicators followed",
    },
  ],
  [
    3,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    4,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    5,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    6,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    7,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    8,
    {
      date: "2026-12-23",
      how: "pressed after INC twice: the pattern number went 02 to 01",
    },
  ],
  [
    11,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    12,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    13,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    14,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    15,
    {
      date: "2026-12-23",
      how: "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)",
    },
  ],
  [
    16,
    {
      date: "2026-12-23",
      how: "pressed twice: the pattern number went 00, 01, 02 (and turned the dial while TAP was held: the tempo went 125 to 127)",
    },
  ],
  [
    20,
    {
      date: "2026-12-23",
      how: "pressed while playing: the unit stopped (its run flag and the PLAY light off)",
    },
  ],
  [
    21,
    {
      date: "2026-12-23",
      how: "pressed after B: the A light and indicator back on, the pattern's A side shown",
    },
  ],
  [
    22,
    {
      date: "2026-12-23",
      how: "pressed: the B indicator lit and the pattern's B side (EMPTY) shown",
    },
  ],
  [
    23,
    {
      date: "2026-12-23",
      how: "pressed while playing: the fill played, then A switched to B, as the manual says",
    },
  ],
  [
    26,
    {
      date: "2026-12-23",
      how: "pressed in SYSTEM SETUP: the page number went 1, 2, 3 (MIDI CH, DRUM IN, DRUM OUT)",
    },
  ],
  [
    27,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    28,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    29,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    30,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    31,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    32,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    33,
    {
      date: "2026-12-23",
      how: "pressed: STEP EDIT lit and the step screen showed; pressed again: back to the pattern",
    },
  ],
  [
    34,
    {
      date: "2026-12-23",
      how: "pressed in SYSTEM SETUP on page 3: back to page 2",
    },
  ],
  [
    35,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    36,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    37,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    38,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    39,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    40,
    {
      date: "2026-12-23",
      how: "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)",
    },
  ],
  [
    42,
    {
      date: "2026-12-23",
      how: "held from the page with the dial turned: the tempo went 125 to 127 and back (Jonno also tapped the tempo from the page)",
    },
  ],
  [
    44,
    {
      date: "2026-12-23",
      how: "pressed: the PERC indicator lit in place of DRUMS; while MUTE was held, it toggled the percussion mute (PERC flashed)",
    },
  ],
  [
    45,
    {
      date: "2026-12-23",
      how: "pressed: the BASS and OCTAVE -1 indicators lit; while MUTE was held, it toggled the bass mute (BASS flashed)",
    },
  ],
  [
    46,
    {
      date: "2026-12-23",
      how: "pressed: PATTERN PLAY lit and the screen showed PATTERN PLAY",
    },
  ],
  [
    47,
    {
      date: "2026-12-23",
      how: "held from the page while pad 1 was held: pad 1 repeated every 120 ms (1/16 at 125 BPM), recorded through the line-in",
    },
  ],
]);

const LATCH_TRIED: ReadonlyMap<number, Tried> = new Map([
  [
    48,
    {
      date: "2026-12-23",
      how: "MUTE held from the page, then DRUM pressed: the drum mute toggled",
    },
  ],
  [
    42,
    {
      date: "2026-12-23",
      how: "held, then the dial turned: the tempo went 125 to 127 and back to 125",
    },
  ],
  [
    47,
    {
      date: "2026-12-23",
      how: "held while pad 1 was held: the pad repeated at the quantize value (1/16)",
    },
  ],
  [
    18,
    {
      date: "2026-12-23",
      how: "held while recording, with pad 1 held: pad 1's recorded hit was erased (gone from the next three loops)",
    },
  ],
  [
    41,
    {
      date: "2026-12-23",
      how: "held, then PLAY pressed: recording started (REC light on, the metronome clicking); a pad hit was recorded and looped",
    },
  ],
  [
    2,
    {
      date: "2026-12-23",
      how: "held, then PLAY pressed: the built-in demo played (PLAYING DEMO), as the manual says",
    },
  ],
  [
    23,
    {
      date: "2026-12-23",
      how: "held past the downbeat while playing: the fill played and A came back (a short press switches to B), as the manual says",
    },
  ],
]);

/** Everything that is not one key. */
const OTHER_CLAIMS: readonly Claim[] = [
  {
    id: "midi.permission",
    what: "Firefox's Web MIDI, which it keeps behind a site permission",
  },
  {
    id: "cable.thru-test",
    what: "The cable test: one harmless SysEx that the SR-18 echoes back while its MIDI THRU is on",
    tested: {
      date: "2026-12-23",
      how: "its exact message sent to a unit: echoed once with MIDI THRU on, not at all with it off (THRU set from the page's keys)",
    },
  },
  {
    id: "link.watch",
    what: "A connected unit that stops answering is noticed (two checks in a row unanswered), checked again every few seconds by itself, and taken up again on the same port when it answers",
    tested: {
      date: "2026-12-25",
      how: "the unit switched off for about 15 s while the page was on Backup & restore: the status line said it had stopped answering and the strip went away, and 13 s after it was switched on again the status line was back on V2.07 with the strip, with nothing pressed on the page",
    },
  },
  {
    id: "xr20",
    what: "An Akai XR20: recognised by its product byte, and every step of this page on it",
  },
  {
    id: "firmware.install-browser",
    what: "Putting V2.07 on a stock unit from the browser: built from Alesis' 1.02 update file and sent through Download Ready",
    tested: {
      date: "2026-12-24",
      how: "V2.07 built in the page from Alesis' 1.02 file (SHA-256 checked) and sent to a unit running stock 1.02 through Download Ready (counter ended at 447k); after a power-cycle the monitor answered V2.07",
    },
  },
  {
    id: "firmware.revert",
    what: "Going back to stock 1.02 from the browser",
    tested: {
      date: "2026-12-24",
      how: "after the page's factory check (252/252 sectors), stock 1.02 sent through Download Ready (1,707 messages, about 3.5 min); after a power-cycle SYSTEM SETUP at power-on showed V1.02 and the monitor stayed silent for 60 s",
    },
  },
  {
    id: "firmware.user-memory",
    what: "A V2.07 firmware send keeps the patterns, songs and Drum Sets in the unit's user memory",
    tested: {
      date: "2026-12-25",
      how: "user memory written back from a capture, then a whole V2.07 send through Download Ready, then SEND OUT MIDI again: the new capture is byte-identical to the one written (730 packets, the same SHA-256)",
    },
  },
  {
    id: "firmware.user-memory-stock",
    what: "What sending stock 1.02 (going back) does to the patterns, songs and Drum Sets in the unit's user memory",
    tested: {
      date: "2026-12-25",
      how: "stock 1.02 sent from the page to a unit on V2.07: a SEND OUT MIDI capture under stock was the same 63,541 bytes as the one taken just before, but for the header's firmware version (V1.02 for V2.07); after V2.07 was sent again, a third capture was identical to the first",
    },
  },
  {
    id: "recovery.browser",
    what: "A recovery from the browser: one sound-ROM sector rebuilt through Download Ready",
    tested: {
      date: "2026-12-24",
      how: "sector 0x0480000 rebuilt from the ROM backup and sent through Download Ready (683 blocks, about 1.5 min); the unit's counter ended at 4735k with no checksum error; after a power-cycle V2.07 booted and all 252 sectors matched the backup",
    },
  },
  {
    id: "loader.long-gaps",
    what: "Whether the boot loader minds long gaps between messages, when the browser slows a tab in the background",
    tested: {
      date: "2026-12-24",
      how: "a recovery of one sector sent with a 1.2 s pause after every 20 blocks and one 15 s pause halfway (a background tab's timers slow to about 1 s): the counter ended at 4735k, no checksum error, and after a power-cycle all 252 sectors matched the backup",
    },
  },
  {
    id: "backup.sector-hash",
    what: "The factory-sound backup's check of each sector against the unit's own hash",
    tested: {
      date: "2026-12-23",
      how: "bank 00 backed up through the page (1 MB, about 17 min over a USB MIDI interface): all 8 sectors matched the unit's own hash, and each equals the same sector read another way (the boot loader dump, the V2.07 app image, the CLI dump, or the sectors an earlier install wrote)",
    },
  },
  {
    id: "firmware.from-1.01",
    what: "Putting V2.07 on a unit that runs stock V1.01",
  },
  {
    id: "firmware.resend",
    what: "Sending firmware again after a send that stopped half-way",
    tested: {
      date: "2026-12-25",
      how: "a V2.07 send cancelled from the page after 570 of 1,707 messages: the unit showed Download 234K, then started to a blank screen; switched on with REC held it showed Download Ready, and a whole send then ended at 447k and the unit answered as V2.07. (That send left 64 bytes at a flash sector boundary unwritten, which another whole send put right: a separate fault, now checked for after every send)",
    },
  },
  {
    id: "firmware.verify",
    what: "The page's check after a V2.07 send that every byte of the firmware is on the unit: the app's flash hashed on the unit 128 KB at a time (writer v2, RAM only) against the V2.07 the page sent",
    tested: {
      date: "2026-12-25",
      how: 'the page\'s step 4 after a V2.07 send from the page (stock 1.02 to V2.07, the counter ended at 447k): "the unit runs V2.07", then "Every byte of V2.07 is on the unit". The same check run on the unit from the page\'s source, against a copy of the image with one byte changed, named that one 128 KB piece',
    },
  },
  {
    id: "backup.rate-hours",
    what: "The factory-sound backup's rate over hours in a browser tab",
    tested: {
      date: "2026-12-24",
      how: "a whole 32 MB backup in a Chrome tab kept in front, over a USB MIDI interface: 1.12 KB/s, steady hour by hour, about 8 h 10 min of reading, with one pause and resume on the way; every sector matched the unit's own hash and all 32 banks equal the CLI dump's",
    },
  },
  {
    id: "capture.send-out",
    what: "Capturing a user-memory backup (the unit's SEND OUT MIDI) in the browser",
    tested: {
      date: "2026-12-23",
      how: "the page listened while the unit sent SEND OUT MIDI (SYSTEM SETUP page 17, REC): 730 packets, the count matching the end message",
    },
  },
  {
    id: "capture.header-version",
    what: "What a unit names in a SEND OUT MIDI dump's header: the firmware's version, then the sound ROM's",
    tested: {
      date: "2026-12-23",
      how: "a V2.07 unit's dump header names V2.07 and V1.06d: the firmware, then the sound ROM (V1.02 units name V1.02 and V1.06d)",
    },
  },
  {
    id: "restore.user-memory",
    what: "Restoring patterns, songs and Drum Sets (user memory) from a captured backup, with its checks before the write",
    tested: {
      date: "2026-12-23",
      how: "a SEND OUT MIDI capture (730 packets) written from the page and read back; after a power-cycle the unit sent its user memory again, byte for byte the file that was written",
    },
  },
  {
    id: "restore.factory-rom",
    what: "Putting the factory sound ROM back from a ROM backup: the compare, then the sectors that differ rewritten",
    tested: {
      date: "2026-12-24",
      how: "57 sectors of a bank install put back from the page with writer v1 (the override, PUT BACK 57), each verified by the unit's hash; after a power-cycle the compare found all 252 sectors equal to the backup",
    },
  },
  {
    id: "stub.v2",
    what: "Flash writer v2: absolute offsets, the bank selected by the writer itself with interrupts off",
    tested: {
      date: "2026-12-24",
      how: "a Drum Set of three samples written with writer v2 (4 sectors, each verified by the unit\'s hash), then put back with it; after a power-cycle the pads played the written samples and the compare read all 252 sectors equal",
    },
  },
  {
    id: "stub.gap-place",
    what: "The flash writers at their current place in RAM (moved out of the app's data block on 23 Dec 2026)",
    tested: {
      date: "2026-12-23",
      how: "v1 at 0x1FD000 and v2 at 0x1FC000 loaded and run on a unit: 256 KB staged through v1 and 32 KB through v2, each checked by the unit's hash; all 252 sound-ROM sectors hashed by both, equal sector for sector; one sector read through each, equal byte for byte (no erase or program run)",
    },
  },
  {
    id: "bank.stereo-or-rate",
    what: "Stereo WAVs, or rates other than 22050 Hz, written to a pad as they are (rates play at their pitch; stereo does not, and is refused)",
    tested: {
      date: "2026-12-24",
      how: "a mono 11025 Hz WAV played at its own pitch (1500 Hz, 309 ms); a stereo 44.1 kHz WAV (L 660 / R 880 Hz) played at half pitch with both channels mixed (330 + 440 Hz in both outputs): stereo is now refused until converted",
    },
  },
  {
    id: "bank.plays-after-power-cycle",
    what: "A sample written from the browser playing after a power-cycle",
    tested: {
      date: "2026-12-24",
      how: "3 tone WAVs (440 Hz / 1 kHz / 2.5 kHz, 400/300/200 ms) built into a Drum Set and written from the page (4 sectors, writer v1); after a power-cycle DRUM pads 1-3 played them over line-in: 440/1000/2500 Hz, 409/309/209 ms",
    },
  },
  {
    id: "bank.minimal-image",
    what: "A Drum Set written without its user pattern and song (the minimal image)",
    tested: {
      date: "2026-12-24",
      how: "the same Drum Set written as setup and Drum Set only (10 blocks, through the user-memory restore); after a power-cycle user Drum Set 000 was there and its pads sounded the same as with the full image (levels and lengths equal, correlation 0.99-1.00)",
    },
  },
  {
    id: "bank.empty-pad-level",
    what: "A written Drum Set's empty pads at level 0",
    tested: {
      date: "2026-12-24",
      how: "the same Drum Set's 9 empty DRUM pads played over line-in: all at the noise floor",
    },
  },
  {
    id: "soundrom.other-versions",
    what: "Sound-ROM versions other than SOUNDROM V1.06d (the one the built-in factory table is from)",
  },
  {
    id: "display.indicators",
    what: "The screen's indicators and the lights, read from where the firmware keeps them (found off line in its code)",
    tested: {
      date: "2026-12-23",
      how: "each indicator and light read through the page followed the key that sets it: DRUMS / PERC / BASS (flashing when muted), A / B / FILL, PRESET / USER, PATTERN PLAY, STEP EDIT, SETUP + SYSTEM + PAGE, the PLAY and REC lights",
    },
  },
  {
    id: "display.chars-past-16",
    what: "How the unit lays out the screen's characters past the 16th",
    tested: {
      date: "2026-12-23",
      how: "the pattern number and tempo (or page number) after the 16th character read back as each key changed them: PATTERN 00-90, tempo 125-127, SYSTEM SETUP pages 1-3",
    },
  },
  {
    id: "display.tempo-light",
    what: "The TEMPO light, drawn pulsing once a beat at the tempo the screen shows (its own pulses are too short to read)",
    tested: {
      date: "2026-12-23",
      how: "looked at on a unit: the TEMPO LED flashes at the tempo whether playing or stopped; the REC LED flashes red when REC is armed, as the page draws them",
    },
  },
  {
    id: "display.glass-words",
    what: "Which word each indicator is on the glass (inferred from the pages that light it; REVERB and COMP/EQ were guesses)",
    tested: {
      date: "2026-12-24",
      how: "photos of the unit's glass beside the page's drawing: EFFECTS lights COMP/EQ, REVERB and DRUM SET together; BASS with the transposition lights OCTAVE and +1 or -1; each the same word the page lights",
    },
  },
  {
    id: "display.drumset-edited",
    what: "DRUMSET EDITED: lit on the DRUM SET and EFFECTS pages once the current kit has been edited (display bits 3 and 27, always together)",
    tested: {
      date: "2026-12-25",
      how: "on preset kit 59, DRUM SET page 2 VOLUME, one step up and back from the page's keys: the kit's edited flag and both bits came on, and the owner saw DRUMSET EDITED lit on the glass (with PAGE, PRESET, QUANTIZE, SWING, DRUMS, DRUM SET, COMP/EQ and REVERB, the other bits on); leaving the page put it out, coming back lit it, and switching to the user bank and back undid the edit and cleared it",
    },
  },
  {
    id: "lcd.field1-line",
    what: "The screen's field 1 drawn on a second line under field 0",
    tested: {
      date: "2026-12-23",
      how: "photographed on a unit in STEP EDIT: field 1 (VOL 4) on a second dot-matrix line under field 0 (001/00), with A and USER beside it",
    },
  },
  {
    id: "pads.light",
    what: "Whether the pads or keys light up on an SR-18",
    tested: {
      date: "2026-12-23",
      how: "looked at on a unit playing and stopped: no pad lights up, and no key has a light; the only lights are REC and TEMPO by the screen",
    },
  },
  {
    id: "hihat.meanings",
    what: "Which hi-hat sound each cymbal picture on pads 4-6 means (the manual doesn't say)",
    tested: {
      date: "2026-12-23",
      how: "pads 4, 5, 6 played on Rock 1's kit and recorded: 125 ms, 342 ms, 729 ms long, so closed, half open, open, as the pictures show",
    },
  },
  {
    id: "page-keys.mapping",
    what: "Which PAGE key is up and which is down",
    tested: {
      date: "2026-12-23",
      how: "the upper key (printed with an up triangle) pressed on a unit in SYSTEM SETUP: page 2 to 3, the same as code 26; 34 goes back",
    },
  },
  {
    id: "dial.inc-dec",
    what: "The VALUE / TEMPO dial from the page: each step one press of INC or DEC",
    tested: {
      date: "2026-12-23",
      how: "turned from the page with TAP held: each step one INC or DEC, the tempo 125, 126, 127, then back",
    },
  },
  {
    id: "play.song-from-top",
    what: "PLAY (PAUSE) from the page starting a song from its top",
    tested: {
      date: "2026-12-24",
      how: "user song 00 stopped, PLAY (code 19) through the idle key bytes: the screen read step 000, PATT00, one beat in at 0.6 s; PLAY while playing paused it and PLAY again resumed where it paused; after STOP (20) PLAY started from step 000 again",
    },
  },
  {
    id: "keys.idle-bytes",
    what: "Keys other than MUTE and DRUM pressed the way this page presses them (through the unit's idle key bytes)",
    tested: {
      date: "2026-12-23",
      how: "every key but RECORD SETUP pressed this way from the page (23 Dec 2026), each checked by the screen read or the line-in",
    },
  },
  {
    id: "setup.layer-channel",
    what: "A layer's MIDI channel (SYSTEM SETUP, MIDI CH) read and changed from the Panel: the unit plays that layer from the new channel at once and reads back what was written",
    tested: {
      date: "2026-12-25",
      how: "read from the unit as DRUMS 10, PERC 10, BASS 1; PERC set to 11 from the page: the unit's own SYSTEM SETUP MIDI CH page then showed PERC 11 (DRUMS 10, BASS 01), and PERC notes 60-65 sent on channel 11 sounded; with PERC set back to 10 from the page, the same notes on channel 11 were silent",
    },
  },
  {
    id: "setup.layer-channel-power-off",
    what: "A layer's channel changed from the Panel goes back to the saved one when the unit is switched off, unless its setup is saved on the unit",
    tested: {
      date: "2026-12-25",
      how: "PERC set from 10 to 11 in working memory, as the Panel sets it (read back as 11); after the unit was switched off and on with nothing saved, it read 10 again",
    },
  },
];

/** Every claim: the keys (key:N), the held keys (latch:N), then the rest. */
export const CLAIMS: readonly Claim[] = [
  ...[...KEY_CLAIM_NAMES].map(([code, name]): Claim => {
    const tested = KEYS_TRIED.get(code);
    return {
      id: `key:${code}`,
      what: `The ${name} key (code ${code}) pressed from the page`,
      ...(tested ? { tested } : {}),
    };
  }),
  ...[...LATCH_CLAIM_NAMES].map(([code, name]): Claim => {
    const tested = LATCH_TRIED.get(code);
    return {
      id: `latch:${code}`,
      what: `${name} held down from the page`,
      ...(tested ? { tested } : {}),
    };
  }),
  ...OTHER_CLAIMS,
];

export type ClaimId =
  | `key:${number}`
  | `latch:${number}`
  | (typeof OTHER_CLAIMS)[number]["id"]
  | (string & {});

const BY_ID: ReadonlyMap<string, Claim> = new Map(CLAIMS.map((c) => [c.id, c]));

/** For tests only: a claim's state as if it had (true) or had not (false) been tried; null puts it back. */
const overrides = new Map<string, boolean>();
export function overrideTestedForTest(
  id: string,
  tested: boolean | null,
): void {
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
  [...KEY_CLAIM_NAMES.keys()].filter(
    (code) => BY_ID.get(`key:${code}`)?.tested,
  ),
);

/** Key codes whose `latch:N` claim is tested: held from the page on a unit. */
export const LATCH_TESTED: ReadonlySet<number> = new Set(
  [...LATCH_CLAIM_NAMES.keys()].filter(
    (code) => BY_ID.get(`latch:${code}`)?.tested,
  ),
);
