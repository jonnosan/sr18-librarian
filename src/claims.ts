/**
 * What was tried on a real unit, and how: the one list. The "untested" labels beside the controls, Help's tables and the README's come from
 * it (a test holds the README to it). A row becomes tried only after that part was done on a real unit through this page; the Demo unit and a
 * simulated unit don't count.
 *
 * Version 2 (28 Dec 2026) is new code around the same steps. A row that version 1 of the page earned stays only because version 2 sends the same
 * messages in the same order, no closer together: tests/golden runs both pages beside each other and fails where that isn't so. What asks or waits
 * in a way of its own begins again at "no". Every `how` says which version it was.
 */
import type { Claim, Claims } from "jtx-panel-kit/core/claims";

const v1 = (day: number, part: string, how: string): Claim => ({ part, unit: true, how: `Version 1, ${day} Dec 2026: ${how}` });
/** What version 2 did on a unit, through this page from its public address. */
const v2 = (part: string, how: string): Claim => ({ part, unit: true, how: `Version 2, 28 Dec 2026: ${how}` });
/** The same done again with version 2. */
const again = (c: Claim, how: string): Claim => ({ ...c, how: `${c.how}. ${v2("", how).how}` });
const no = (part: string, how = "Not tried"): Claim => ({ part, unit: false, how });

// ---- the keys
/** The panel's keys by code, as printed (write/stub.ts KEYS). 9, RECORD SETUP, isn't here: it is never sent, so it makes no claim. */
export const KEY_CLAIM_NAMES: ReadonlyMap<number, string> = new Map([
  [1, "PRESET/USER"], [2, "PATTERN/SONG"], [3, "Number 1"], [4, "Number 2"], [5, "Number 3"], [6, "Number 4"], [7, "Number 5"], [8, "DEC"], [10, "DRUM SET"],
  [11, "Number 6"], [12, "Number 7"], [13, "Number 8"], [14, "Number 9"], [15, "Number 0"], [16, "INC"], [17, "EFFECTS"], [18, "ERASE"], [19, "PLAY (PAUSE)"], [20, "STOP"],
  [21, "A"], [22, "B"], [23, "FILL"], [24, "SAVE/COPY"], [25, "SYSTEM SETUP"], [26, "PAGE up"], [27, "Pad 7 Tom 1"], [28, "Pad 8 Tom 2"], [29, "Pad 9 Tom 3"],
  [30, "Pad 10 Crash"], [31, "Pad 11 Ride"], [32, "Pad 12 Bell"], [33, "STEP EDIT"], [34, "PAGE down"], [35, "Pad 1 Kick"], [36, "Pad 2 Snare 1"], [37, "Pad 3 Snare 2"],
  [38, "Pad 4 HiHat"], [39, "Pad 5 HiHat"], [40, "Pad 6 HiHat"], [41, "REC (ENTER)"], [42, "TAP TEMPO"], [43, "DRUM"], [44, "PERC"], [45, "BASS"], [46, "PATTERN PLAY"],
  [47, "ROLL"], [48, "MUTE"],
]);
/** The keys that may be held from the page (panel/layout.ts LATCHABLE), by code. */
export const LATCH_CLAIM_NAMES: ReadonlyMap<number, string> = new Map([[48, "MUTE"], [42, "TAP TEMPO"], [47, "ROLL"], [18, "ERASE"], [41, "REC"], [2, "PATTERN/SONG"], [23, "FILL"]]);

const PRESSED: readonly (readonly [codes: readonly number[], how: string])[] = [
  [[1], "pressed twice from the page: the pattern went to PRESET 00 (Rock 1) and back to USER 00; the PRESET / USER indicators followed"],
  [[2,10,17,18,24,25,41], "pressed from the page: it worked"],
  [[3,4,5,6,7,11,12,13,14,15], "with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time)"],
  [[8], "pressed after INC twice: the pattern number went 02 to 01"],
  [[16], "pressed twice: the pattern number went 00, 01, 02 (and turned the dial while TAP was held: the tempo went 125 to 127)"],
  [[19], "pressed while playing, it paused the unit; it has started a stopped unit (a pattern after a fresh boot, and a stopped song, which it continued)"],
  [[20], "pressed while playing: the unit stopped (its run flag and the PLAY light off)"],
  [[21], "pressed after B: the A light and indicator back on, the pattern's A side shown"],
  [[22], "pressed: the B indicator lit and the pattern's B side (EMPTY) shown"],
  [[23], "pressed while playing: the fill played, then A switched to B, as the manual says"],
  [[26], "pressed in SYSTEM SETUP: the page number went 1, 2, 3 (MIDI CH, DRUM IN, DRUM OUT)"],
  [[27,28,29,30,31,32,35,36,37,38,39,40], "pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's)"],
  [[33], "pressed: STEP EDIT lit and the step screen showed; pressed again: back to the pattern"],
  [[34], "pressed in SYSTEM SETUP on page 3: back to page 2"],
  [[42], "held from the page with the dial turned: the tempo went 125 to 127 and back (the tempo was also tapped from the page)"],
  [[43], "pressed while MUTE was held from the page: the drum mute toggled"],
  [[44], "pressed: the PERC indicator lit in place of DRUMS; while MUTE was held, it toggled the percussion mute (PERC flashed)"],
  [[45], "pressed: the BASS and OCTAVE -1 indicators lit; while MUTE was held, it toggled the bass mute (BASS flashed)"],
  [[46], "pressed: PATTERN PLAY lit and the screen showed PATTERN PLAY"],
  [[47], "held from the page while pad 1 was held: pad 1 repeated every 120 ms (1/16 at 125 BPM), recorded through the line-in"],
  [[48], "held from the page (its held bit set), and held while DRUM was pressed: the drum mute toggled; every key byte put back"],
];
const HELD: readonly (readonly [code: number, how: string])[] = [
  [48, "MUTE held from the page, then DRUM pressed: the drum mute toggled"],
  [42, "held, then the dial turned: the tempo went 125 to 127 and back to 125"],
  [47, "held while pad 1 was held: the pad repeated at the quantize value (1/16)"],
  [18, "held while recording, with pad 1 held: pad 1's recorded hit was erased (gone from the next three loops)"],
  [41, "held, then PLAY pressed: recording started (REC light on, the metronome clicking); a pad hit was recorded and looped"],
  [2, "held, then PLAY pressed: the built-in demo played (PLAYING DEMO), as the manual says"],
  [23, "held past the downbeat while playing: the fill played and A came back (a short press switches to B), as the manual says"],
];
/** One row for each key pressed (`key:N`) and each key held (`latch:N`): Help and the README show them apart from the rest. */
export const KEY_CLAIMS: Claims = Object.fromEntries([
  ...[...KEY_CLAIM_NAMES].map(([code, name]) => { const at = PRESSED.find(([c]) => c.includes(code)); return [`key:${code}`, at ? v1(23, `${name}, pressed`, at[1]) : no(`${name}, pressed`)]; }),
  ...[...LATCH_CLAIM_NAMES].map(([code, name]) => { const at = HELD.find(([c]) => c === code); return [`latch:${code}`, at ? v1(23, `${name}, held down`, at[1]) : no(`${name}, held down`)]; }),
]);
const tried = (kind: string) => new Set(Object.entries(KEY_CLAIMS).filter(([id, c]) => id.startsWith(kind) && c.unit).map(([id]) => Number(id.slice(kind.length))));
/** Key codes that were pressed from the page on a unit, and those that were held. */
export const TESTED_KEYS: ReadonlySet<number> = tried("key:");
export const LATCH_TESTED: ReadonlySet<number> = tried("latch:");
const all = (n: number, of: number) => (n === of ? "All of them" : `${n} of ${of}`);

// ---- everything else
export const CLAIMS = {
  "page.version-2": v2("This version of the page, on a unit: connecting, the ports remembered after a reload, a second tab taking the unit over",
    "all three, in Chrome on a Mac over a USB MIDI interface; 19 of the keys, the dial and pad 1 worked from the page, and TAP TEMPO held with the dial"),
  "link.cable": no("The cable pulled and put back while the page is connected", "Version 2 on simulated units only"),
  "keys.each": { part: "The panel's keys and pads, each pressed from the page (all but RECORD SETUP, which is never sent)", unit: TESTED_KEYS.size === KEY_CLAIM_NAMES.size, how: `Version 1, 23 Dec 2026: ${all(TESTED_KEYS.size, KEY_CLAIM_NAMES.size)}; what each one did is in the list of keys` },
  "keys.held": { part: "MUTE, TAP TEMPO, ROLL, ERASE, REC, PATTERN/SONG and FILL, held down from the page", unit: LATCH_TESTED.size === LATCH_CLAIM_NAMES.size, how: `Version 1, 23 Dec 2026: ${all(LATCH_TESTED.size, LATCH_CLAIM_NAMES.size)}; what each one did is in the list of keys` },
  "midi.permission": no("Firefox's Web MIDI, which it keeps behind a site permission"),
  "cable.thru-test": v1(23, "The cable test: one harmless SysEx that the SR-18 echoes back while its MIDI THRU is on",
    "its exact message sent to a unit: echoed once with MIDI THRU on, not at all with it off (THRU set from the page's keys)"),
  "link.watch": no("A unit that stops answering is noticed, asked again every few seconds, and taken up again on the same port when it answers",
    "Version 1 did so on a unit (25 Dec 2026). Version 2 asks in a way of its own, tried on simulated units only"),
  "keys.lost-answer": no("A key is let go of also when the unit's answer to it was lost: the page asks again at once, and lets go as soon as the unit answers",
    "New in version 2, tried on simulated units only"),
  "xr20": no("An Akai XR20: recognised by its product byte, and every step of this page on it"),
  "firmware.install-browser": again(v1(24, "Putting V2.07 on a stock unit from the browser: built from Alesis' 1.02 update file and sent through Download Ready",
    "V2.07 built in the page from Alesis' 1.02 file (SHA-256 checked) and sent to a unit running stock 1.02 through Download Ready (counter ended at 447k); after a power-cycle the monitor answered V2.07"),
    "sent to a unit on stock 1.02, broken off, and then sent whole (the row about sending again); the unit answered as V2.07"),
  "firmware.revert": again(v1(24, "Going back to stock 1.02 from the browser",
    "after the page's factory check (252/252 sectors), stock 1.02 sent through Download Ready (1,707 messages, about 3.5 min); after a power-cycle SYSTEM SETUP at power-on showed V1.02 and the monitor stayed silent for 60 s"),
    "after the page's check of all 252 sectors, 1.02 sent in about 3.5 min; the unit showed V1.02 and answered nothing"),
  "firmware.user-memory": again(v1(25, "A V2.07 firmware send keeps the patterns, songs and Drum Sets in the unit's user memory",
    "user memory written back from a capture, then a whole V2.07 send through Download Ready, then SEND OUT MIDI again: the new capture is byte-identical to the one written (730 packets, the same SHA-256)"),
    "after stock 1.02, a V2.07 send that was broken off and a whole one, the SEND OUT MIDI capture was the same, byte for byte, as the one before them all"),
  "firmware.user-memory-stock": v1(25, "What sending stock 1.02 (going back) does to the patterns, songs and Drum Sets in the unit's user memory",
    "stock 1.02 sent from the page to a unit on V2.07: a SEND OUT MIDI capture under stock was the same 63,541 bytes as the one taken just before, but for the header's firmware version (V1.02 for V2.07); after V2.07 was sent again, a third capture was identical to the first"),
  "recovery.browser": again(v1(24, "A recovery from the browser: one sound-ROM sector rebuilt through Download Ready",
    "sector 0x0480000 rebuilt from the ROM backup and sent through Download Ready (683 blocks, about 1.5 min); the unit's counter ended at 4735k with no checksum error; after a power-cycle V2.07 booted and all 252 sectors matched the backup"),
    "sector 0x0480000 once more, 683 blocks in 1.5 min; the counter ended at 4735k, and all 252 sectors matched the backup after the restart"),
  "loader.long-gaps": v1(24, "Whether the boot loader minds long gaps between messages, when the browser slows a tab in the background",
    "a recovery of one sector sent with a 1.2 s pause after every 20 blocks and one 15 s pause halfway (a background tab's timers slow to about 1 s): the counter ended at 4735k, no checksum error, and after a power-cycle all 252 sectors matched the backup"),
  "backup.sector-hash": v1(23, "The factory-sound backup's check of each sector against the unit's own hash",
    "bank 00 backed up through the page (1 MB, about 17 min over a USB MIDI interface): all 8 sectors matched the unit's own hash, and each equals the same sector read another way (the boot loader dump, the V2.07 app image, the CLI dump, or the sectors an earlier install wrote)"),
  "firmware.from-1.01": no("Putting V2.07 on a unit that runs stock V1.01"),
  "firmware.resend": again(v1(25, "Sending firmware again after a send that stopped half-way",
    "a V2.07 send cancelled from the page after 570 of 1,707 messages: the unit showed Download 234K, then started to a blank screen; switched on with REC held it showed Download Ready, and a whole send then ended at 447k and the unit answered as V2.07. (That send left 64 bytes at a flash sector boundary unwritten, which another whole send put right: a separate fault, now checked for after every send)"),
    "stopped from the page after 593 of 1,707 messages, and the page reloaded: it still knew, and asked for ten seconds of power off; then the whole send, and every byte was on the unit"),
  "firmware.verify": again(v1(25, "The page's check after a V2.07 send that every byte of the firmware is on the unit: the app's flash hashed on the unit 128 KB at a time (writer v2, RAM only) against the V2.07 the page sent",
    "the page's step 4 after a V2.07 send from the page (stock 1.02 to V2.07, the counter ended at 447k): \"the unit runs V2.07\", then \"Every byte of V2.07 is on the unit\". The same check run on the unit from the page's source, against a copy of the image with one byte changed, named that one 128 KB piece"),
    "\"Every byte of V2.07 is on the unit\" after the whole send"),
  "backup.rate-hours": v1(24, "The factory-sound backup's rate over hours in a browser tab",
    "a whole 32 MB backup in a Chrome tab kept in front, over a USB MIDI interface: 1.12 KB/s, steady hour by hour, about 8 h 10 min of reading, with one pause and resume on the way; every sector matched the unit's own hash and all 32 banks equal the CLI dump's"),
  "capture.send-out": again(v1(23, "Capturing a user-memory backup (the unit's SEND OUT MIDI) in the browser",
    "the page listened while the unit sent SEND OUT MIDI (SYSTEM SETUP page 17, REC): 730 packets, the count matching the end message"),
    "three captures (730, 12 and 730 packets), each as many as the unit said it sent"),
  "capture.header-version": v1(23, "What a unit names in a SEND OUT MIDI dump's header: the firmware's version, then the sound ROM's",
    "a V2.07 unit's dump header names V2.07 and V1.06d: the firmware, then the sound ROM (V1.02 units name V1.02 and V1.06d)"),
  "restore.user-memory": again(v1(23, "Restoring patterns, songs and Drum Sets (user memory) from a captured backup, with its checks before the write",
    "a SEND OUT MIDI capture (730 packets) written from the page and read back; after a power-cycle the unit sent its user memory again, byte for byte the file that was written"),
    "730 blocks written in under a minute and read back; after the restarts the unit sent the same file again, byte for byte"),
  "restore.factory-rom": again(v1(24, "Putting the factory sound ROM back from a ROM backup: the compare, then the sectors that differ rewritten",
    "57 sectors of a bank install put back from the page with writer v1 (the override, PUT BACK 57), each verified by the unit's hash; after a power-cycle the compare found all 252 sectors equal to the backup"),
    "the 2 sectors of a test Drum Set put back in 3.5 minutes; all 252 sectors equal"),
  "stub.v2": again(v1(24, "Flash writer v2: absolute offsets, the bank selected by the writer itself with interrupts off",
    "a Drum Set of three samples written with writer v2 (4 sectors, each verified by the unit's hash), then put back with it; after a power-cycle the pads played the written samples and the compare read all 252 sectors equal"),
    "one sample written (2 sectors) and put back"),
  "stub.gap-place": v1(23, "The flash writers at their current place in RAM (moved out of the app's data block on 23 Dec 2026)",
    "v1 at 0x1FD000 and v2 at 0x1FC000 loaded and run on a unit: 256 KB staged through v1 and 32 KB through v2, each checked by the unit's hash; all 252 sound-ROM sectors hashed by both, equal sector for sector; one sector read through each, equal byte for byte (no erase or program run)"),
  "bank.stereo-or-rate": v1(24, "Stereo WAVs, or rates other than 22050 Hz, written to a pad as they are (rates play at their pitch; stereo does not, and is refused)",
    "a mono 11025 Hz WAV played at its own pitch (1500 Hz, 309 ms); a stereo 44.1 kHz WAV (L 660 / R 880 Hz) played at half pitch with both channels mixed (330 + 440 Hz in both outputs): stereo is now refused until converted"),
  "bank.plays-after-power-cycle": v1(24, "A sample written from the browser playing after a power-cycle",
    "3 tone WAVs (440 Hz / 1 kHz / 2.5 kHz, 400/300/200 ms) built into a Drum Set and written from the page (4 sectors, writer v1); after a power-cycle DRUM pads 1-3 played them over line-in: 440/1000/2500 Hz, 409/309/209 ms"),
  "bank.minimal-image": v1(24, "A Drum Set written without its user pattern and song (the minimal image)",
    "the same Drum Set written as setup and Drum Set only (10 blocks, through the user-memory restore); after a power-cycle user Drum Set 000 was there and its pads sounded the same as with the full image (levels and lengths equal, correlation 0.99-1.00)"),
  "bank.choose": v2("How a written Drum Set is chosen on the unit",
    "by hand: DRUM SET, PRESET/USER, then 000 showed BANK, the set just written. Its user pattern 00 has no notes, and the unit shows a factory pattern (World 2) in such a slot, so neither that pattern nor user song 00 brings the Drum Set"),
  "bank.empty-pad-level": v1(24, "A written Drum Set's empty pads at level 0",
    "the same Drum Set's 9 empty DRUM pads played over line-in: all at the noise floor"),
  "soundrom.other-versions": no("Sound-ROM versions other than SOUNDROM V1.06d (the one the built-in factory table is from)"),
  "display.indicators": v1(23, "The screen's indicators and the lights, read from where the firmware keeps them (found off line in its code)",
    "each indicator and light read through the page followed the key that sets it: DRUMS / PERC / BASS (flashing when muted), A / B / FILL, PRESET / USER, PATTERN PLAY, STEP EDIT, SETUP + SYSTEM + PAGE, the PLAY and REC lights"),
  "display.chars-past-16": v1(23, "How the unit lays out the screen's characters past the 16th",
    "the pattern number and tempo (or page number) after the 16th character read back as each key changed them: PATTERN 00-90, tempo 125-127, SYSTEM SETUP pages 1-3"),
  "display.tempo-light": v1(23, "The TEMPO light, drawn pulsing once a beat at the tempo the screen shows (its own pulses are too short to read)",
    "looked at on a unit: the TEMPO LED flashes at the tempo whether playing or stopped; the REC LED flashes red when REC is armed, as the page draws them"),
  "display.glass-words": v1(24, "Which word each indicator is on the glass (inferred from the pages that light it; REVERB and COMP/EQ were guesses)",
    "photos of the unit's glass beside the page's drawing: EFFECTS lights COMP/EQ, REVERB and DRUM SET together; BASS with the transposition lights OCTAVE and +1 or -1; each the same word the page lights"),
  "display.drumset-edited": v1(25, "DRUMSET EDITED: lit on the DRUM SET and EFFECTS pages once the current kit has been edited (display bits 3 and 27, always together)",
    "on preset kit 59, DRUM SET page 2 VOLUME, one step up and back from the page's keys: the kit's edited flag and both bits came on, and the owner saw DRUMSET EDITED lit on the glass (with PAGE, PRESET, QUANTIZE, SWING, DRUMS, DRUM SET, COMP/EQ and REVERB, the other bits on); leaving the page put it out, coming back lit it, and switching to the user bank and back undid the edit and cleared it"),
  "lcd.field1-line": v1(23, "The screen's field 1 drawn on a second line under field 0",
    "photographed on a unit in STEP EDIT: field 1 (VOL 4) on a second dot-matrix line under field 0 (001/00), with A and USER beside it"),
  "pads.light": v1(23, "Whether the pads or keys light up on an SR-18",
    "looked at on a unit playing and stopped: no pad lights up, and no key has a light; the only lights are REC and TEMPO by the screen"),
  "hihat.meanings": v1(23, "Which hi-hat sound each cymbal picture on pads 4-6 means (the manual doesn't say)",
    "pads 4, 5, 6 played on Rock 1's kit and recorded: 125 ms, 342 ms, 729 ms long, so closed, half open, open, as the pictures show"),
  "page-keys.mapping": v1(23, "Which PAGE key is up and which is down",
    "the upper key (printed with an up triangle) pressed on a unit in SYSTEM SETUP: page 2 to 3, the same as code 26; 34 goes back"),
  "dial.inc-dec": v1(23, "The VALUE / TEMPO dial from the page: each step one press of INC or DEC",
    "turned from the page with TAP held: each step one INC or DEC, the tempo 125, 126, 127, then back"),
  "play.song-from-top": v1(24, "PLAY (PAUSE) from the page starting a song from its top",
    "user song 00 stopped, PLAY (code 19) through the idle key bytes: the screen read step 000, PATT00, one beat in at 0.6 s; PLAY while playing paused it and PLAY again resumed where it paused; after STOP (20) PLAY started from step 000 again"),
  "keys.idle-bytes": v1(23, "Keys other than MUTE and DRUM pressed the way this page presses them (through the unit's idle key bytes)",
    "every key but RECORD SETUP pressed this way from the page (23 Dec 2026), each checked by the screen read or the line-in"),
  "setup.layer-channel": v1(25, "A layer's MIDI channel (SYSTEM SETUP, MIDI CH) read and changed from the Panel: the unit plays that layer from the new channel at once and reads back what was written",
    "read from the unit as DRUMS 10, PERC 10, BASS 1; PERC set to 11 from the page: the unit's own SYSTEM SETUP MIDI CH page then showed PERC 11 (DRUMS 10, BASS 01), and PERC notes 60-65 sent on channel 11 sounded; with PERC set back to 10 from the page, the same notes on channel 11 were silent"),
  "setup.layer-channel-power-off": v1(25, "A layer's channel changed from the Panel goes back to the saved one when the unit is switched off, unless its setup is saved on the unit",
    "PERC set from 10 to 11 in working memory, as the Panel sets it (read back as 11); after the unit was switched off and on with nothing saved, it read 10 again"),
} as const satisfies Claims;
export type ClaimId = keyof typeof CLAIMS;
/** Any claim by its id, the keys' too, or undefined. */
export const claim = (id: string): Claim | undefined => (CLAIMS as Claims)[id] ?? KEY_CLAIMS[id];
export const isTested = (id: ClaimId): boolean => CLAIMS[id].unit;
