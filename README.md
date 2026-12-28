# SR-18 Librarian

A web page that drives an Alesis SR-18 drum machine over Web MIDI: **https://sr18.jamtronix.com**

![The page's Panel on a Demo unit: the screen live (pattern Rock 1, tempo 120), its keys, dial and pads, and the MIDI channels](docs/panel.png)

It puts V2.07 on a stock SR-18 (Alesis' own 1.02 firmware with a SysEx memory monitor added, built in your browser
from your own copy of the 1.02 update) and takes it back to stock. With V2.07 on, the page shows the unit's panel live
and plays its keys, backs up the 32 MB factory sound ROM, lets you browse and audition every sample, sound and Drum
Set, writes your own samples to a user Drum Set, saves and restores your patterns, songs and Drum Sets, and rebuilds a
damaged sound-ROM sector through the boot loader. Everything can be tried first on a **Demo unit**, a simulated SR-18
in the page, with no hardware.

- **Install and going back:** [INSTALL.md](INSTALL.md), the same steps the page's Firmware tab walks through.
- **Source code of V2.07:** [firmware/](firmware/), with the script that builds the same file as the page.
- **Something wrong?** [Report a bug](https://github.com/jonnosan/sr18-librarian/issues/new).
- **How to use it:** the page's own Help tab (it opens without a unit).
- **How the SR-18 works** (the monitor, the memory map, the sound ROM, the update format):
  [jtx-undocumented-midi-details/sr18](https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18).

It is a port of the SR-18 support in [jtx-remote](https://github.com/jonnosan/jtx-remote), a Python command-line tool,
to TypeScript; parity tests replay the Python's transcripts so the page sends exactly the same bytes.

At your own risk. Not made or endorsed by Alesis.

## The page

| ID | Tab | What it does |
|---|---|---|
| P1 | Start | What this is, and three ways in: your SR-18 with V2.07, one that still has its original firmware, or no unit (five Demo units) |
| P2 | Panel | The unit's front panel, live: its screen and lights, its keys and dial, keys held down, and each layer's MIDI channel. On a phone its blocks stand under one another, with keys for a finger. On every other tab a small strip has the screen in words, and REC, PLAY and STOP |
| P3 | Sounds | Every factory sample, sound and kit, from the ROM backup or from the unit: listen, save as WAV or as a table |
| P4 | Drum Sets | Your own WAVs on a user Drum Set's pads, in place of factory samples. The plan shows every factory sound and kit that changes. Then the write, with the unit's sound ROM checked against the backup first; one that stopped is run again |
| P5 | Backup & restore | The 32 MB ROM backup (about 8 hours over MIDI, each sector checked against the unit's own sum, to pause and go on with; saved and brought in as a folder or a .tar). Your patterns, songs and Drum Sets (SEND OUT MIDI), and writing them back. The factory sounds put back |
| P6 | Firmware | V2.07 on, or the original 1.02 back (after a check that the sounds are the factory ones), step by step, on your unit or for practice on a pretend one; the look whether every byte landed; what to do when nothing happens. Recovery of one sound-ROM sector |
| P7 | MIDI log | Every message both ways, in words |
| P8 | Help | Start, controls, what V2.07 adds, firmware, limits, what was tried on a unit, nothing happens?, more, credits, privacy |

A backup that version 1 made opens as it is: the same files in the same place of the browser.

## What was tried on a unit

The Demo unit doesn't count. This is **version 2** of the page, new code around the steps of version 1. A row that version 1 earned on a real SR-18 stays
"yes" only because version 2 sends the unit the same messages in the same order, no closer together: `tests/golden/` runs both pages beside each other
and fails where that isn't so. **Version 2 itself hasn't been on a real unit yet**, and what asks or waits in a way of its own begins again at "no". The
page marks every "no" **untested** where it appears. This table, the page's labels and its Help come from one list (`src/claims.ts`).

| Part | On a real unit | How |
|---|---|---|
| This version of the page, on a unit: connecting, the ports remembered after a reload, a second tab taking the unit over | yes | Version 2, 28 Dec 2026: all three, in Chrome on a Mac over a USB MIDI interface; 19 of the keys, the dial and pad 1 worked from the page, and TAP TEMPO held with the dial |
| The cable pulled and put back while the page is connected | no | Version 2 on simulated units only |
| The panel's keys and pads, each pressed from the page (all but RECORD SETUP, which is never sent) | yes | Version 1, 23 Dec 2026: All of them; what each one did is in the list of keys |
| MUTE, TAP TEMPO, ROLL, ERASE, REC, PATTERN/SONG and FILL, held down from the page | yes | Version 1, 23 Dec 2026: All of them; what each one did is in the list of keys |
| Firefox's Web MIDI, which it keeps behind a site permission | no | Not tried |
| The cable test: one harmless SysEx that the SR-18 echoes back while its MIDI THRU is on | yes | Version 1, 23 Dec 2026: its exact message sent to a unit: echoed once with MIDI THRU on, not at all with it off (THRU set from the page's keys) |
| A unit that stops answering is noticed, asked again every few seconds, and taken up again on the same port when it answers | no | Version 1 did so on a unit (25 Dec 2026). Version 2 asks in a way of its own, tried on simulated units only |
| A key is let go of also when the unit's answer to it was lost: the page asks again at once, and lets go as soon as the unit answers | no | New in version 2, tried on simulated units only |
| An Akai XR20: recognised by its product byte, and every step of this page on it | no | Not tried |
| Putting V2.07 on a stock unit from the browser: built from Alesis' 1.02 update file and sent through Download Ready | yes | Version 1, 24 Dec 2026: V2.07 built in the page from Alesis' 1.02 file (SHA-256 checked) and sent to a unit running stock 1.02 through Download Ready (counter ended at 447k); after a power-cycle the monitor answered V2.07. Version 2, 28 Dec 2026: sent to a unit on stock 1.02, broken off, and then sent whole (the row about sending again); the unit answered as V2.07 |
| Going back to stock 1.02 from the browser | yes | Version 1, 24 Dec 2026: after the page's factory check (252/252 sectors), stock 1.02 sent through Download Ready (1,707 messages, about 3.5 min); after a power-cycle SYSTEM SETUP at power-on showed V1.02 and the monitor stayed silent for 60 s. Version 2, 28 Dec 2026: after the page's check of all 252 sectors, 1.02 sent in about 3.5 min; the unit showed V1.02 and answered nothing |
| A V2.07 firmware send keeps the patterns, songs and Drum Sets in the unit's user memory | yes | Version 1, 25 Dec 2026: user memory written back from a capture, then a whole V2.07 send through Download Ready, then SEND OUT MIDI again: the new capture is byte-identical to the one written (730 packets, the same SHA-256). Version 2, 28 Dec 2026: after stock 1.02, a V2.07 send that was broken off and a whole one, the SEND OUT MIDI capture was the same, byte for byte, as the one before them all |
| What sending stock 1.02 (going back) does to the patterns, songs and Drum Sets in the unit's user memory | yes | Version 1, 25 Dec 2026: stock 1.02 sent from the page to a unit on V2.07: a SEND OUT MIDI capture under stock was the same 63,541 bytes as the one taken just before, but for the header's firmware version (V1.02 for V2.07); after V2.07 was sent again, a third capture was identical to the first |
| A recovery from the browser: one sound-ROM sector rebuilt through Download Ready | yes | Version 1, 24 Dec 2026: sector 0x0480000 rebuilt from the ROM backup and sent through Download Ready (683 blocks, about 1.5 min); the unit's counter ended at 4735k with no checksum error; after a power-cycle V2.07 booted and all 252 sectors matched the backup. Version 2, 28 Dec 2026: sector 0x0480000 once more, 683 blocks in 1.5 min; the counter ended at 4735k, and all 252 sectors matched the backup after the restart |
| Whether the boot loader minds long gaps between messages, when the browser slows a tab in the background | yes | Version 1, 24 Dec 2026: a recovery of one sector sent with a 1.2 s pause after every 20 blocks and one 15 s pause halfway (a background tab's timers slow to about 1 s): the counter ended at 4735k, no checksum error, and after a power-cycle all 252 sectors matched the backup |
| The factory-sound backup's check of each sector against the unit's own hash | yes | Version 1, 23 Dec 2026: bank 00 backed up through the page (1 MB, about 17 min over a USB MIDI interface): all 8 sectors matched the unit's own hash, and each equals the same sector read another way (the boot loader dump, the V2.07 app image, the CLI dump, or the sectors an earlier install wrote) |
| Putting V2.07 on a unit that runs stock V1.01 | no | Not tried |
| Sending firmware again after a send that stopped half-way | yes | Version 1, 25 Dec 2026: a V2.07 send cancelled from the page after 570 of 1,707 messages: the unit showed Download 234K, then started to a blank screen; switched on with REC held it showed Download Ready, and a whole send then ended at 447k and the unit answered as V2.07. (That send left 64 bytes at a flash sector boundary unwritten, which another whole send put right: a separate fault, now checked for after every send). Version 2, 28 Dec 2026: stopped from the page after 593 of 1,707 messages, and the page reloaded: it still knew, and asked for ten seconds of power off; then the whole send, and every byte was on the unit |
| The page's check after a V2.07 send that every byte of the firmware is on the unit: the app's flash hashed on the unit 128 KB at a time (writer v2, RAM only) against the V2.07 the page sent | yes | Version 1, 25 Dec 2026: the page's step 4 after a V2.07 send from the page (stock 1.02 to V2.07, the counter ended at 447k): "the unit runs V2.07", then "Every byte of V2.07 is on the unit". The same check run on the unit from the page's source, against a copy of the image with one byte changed, named that one 128 KB piece. Version 2, 28 Dec 2026: "Every byte of V2.07 is on the unit" after the whole send |
| The factory-sound backup's rate over hours in a browser tab | yes | Version 1, 24 Dec 2026: a whole 32 MB backup in a Chrome tab kept in front, over a USB MIDI interface: 1.12 KB/s, steady hour by hour, about 8 h 10 min of reading, with one pause and resume on the way; every sector matched the unit's own hash and all 32 banks equal the CLI dump's |
| Capturing a user-memory backup (the unit's SEND OUT MIDI) in the browser | yes | Version 1, 23 Dec 2026: the page listened while the unit sent SEND OUT MIDI (SYSTEM SETUP page 17, REC): 730 packets, the count matching the end message. Version 2, 28 Dec 2026: three captures (730, 12 and 730 packets), each as many as the unit said it sent |
| What a unit names in a SEND OUT MIDI dump's header: the firmware's version, then the sound ROM's | yes | Version 1, 23 Dec 2026: a V2.07 unit's dump header names V2.07 and V1.06d: the firmware, then the sound ROM (V1.02 units name V1.02 and V1.06d) |
| Restoring patterns, songs and Drum Sets (user memory) from a captured backup, with its checks before the write | yes | Version 1, 23 Dec 2026: a SEND OUT MIDI capture (730 packets) written from the page and read back; after a power-cycle the unit sent its user memory again, byte for byte the file that was written. Version 2, 28 Dec 2026: 730 blocks written in under a minute and read back; after the restarts the unit sent the same file again, byte for byte |
| Putting the factory sound ROM back from a ROM backup: the compare, then the sectors that differ rewritten | yes | Version 1, 24 Dec 2026: 57 sectors of a bank install put back from the page with writer v1 (the override, PUT BACK 57), each verified by the unit's hash; after a power-cycle the compare found all 252 sectors equal to the backup. Version 2, 28 Dec 2026: the 2 sectors of a test Drum Set put back in 3.5 minutes; all 252 sectors equal |
| Flash writer v2: absolute offsets, the bank selected by the writer itself with interrupts off | yes | Version 1, 24 Dec 2026: a Drum Set of three samples written with writer v2 (4 sectors, each verified by the unit's hash), then put back with it; after a power-cycle the pads played the written samples and the compare read all 252 sectors equal. Version 2, 28 Dec 2026: one sample written (2 sectors) and put back |
| The flash writers at their current place in RAM (moved out of the app's data block on 23 Dec 2026) | yes | Version 1, 23 Dec 2026: v1 at 0x1FD000 and v2 at 0x1FC000 loaded and run on a unit: 256 KB staged through v1 and 32 KB through v2, each checked by the unit's hash; all 252 sound-ROM sectors hashed by both, equal sector for sector; one sector read through each, equal byte for byte (no erase or program run) |
| Stereo WAVs, or rates other than 22050 Hz, written to a pad as they are (rates play at their pitch; stereo does not, and is refused) | yes | Version 1, 24 Dec 2026: a mono 11025 Hz WAV played at its own pitch (1500 Hz, 309 ms); a stereo 44.1 kHz WAV (L 660 / R 880 Hz) played at half pitch with both channels mixed (330 + 440 Hz in both outputs): stereo is now refused until converted |
| A sample written from the browser playing after a power-cycle | yes | Version 1, 24 Dec 2026: 3 tone WAVs (440 Hz / 1 kHz / 2.5 kHz, 400/300/200 ms) built into a Drum Set and written from the page (4 sectors, writer v1); after a power-cycle DRUM pads 1-3 played them over line-in: 440/1000/2500 Hz, 409/309/209 ms |
| A Drum Set written without its user pattern and song (the minimal image) | yes | Version 1, 24 Dec 2026: the same Drum Set written as setup and Drum Set only (10 blocks, through the user-memory restore); after a power-cycle user Drum Set 000 was there and its pads sounded the same as with the full image (levels and lengths equal, correlation 0.99-1.00) |
| How a written Drum Set is chosen on the unit | yes | Version 2, 28 Dec 2026: by hand: DRUM SET, PRESET/USER, then 000 showed BANK, the set just written. Its user pattern 00 has no notes, and the unit shows a factory pattern (World 2) in such a slot, so neither that pattern nor user song 00 brings the Drum Set |
| A written Drum Set's empty pads at level 0 | yes | Version 1, 24 Dec 2026: the same Drum Set's 9 empty DRUM pads played over line-in: all at the noise floor |
| Sound-ROM versions other than SOUNDROM V1.06d (the one the built-in factory table is from) | no | Not tried |
| The screen's indicators and the lights, read from where the firmware keeps them (found off line in its code) | yes | Version 1, 23 Dec 2026: each indicator and light read through the page followed the key that sets it: DRUMS / PERC / BASS (flashing when muted), A / B / FILL, PRESET / USER, PATTERN PLAY, STEP EDIT, SETUP + SYSTEM + PAGE, the PLAY and REC lights |
| How the unit lays out the screen's characters past the 16th | yes | Version 1, 23 Dec 2026: the pattern number and tempo (or page number) after the 16th character read back as each key changed them: PATTERN 00-90, tempo 125-127, SYSTEM SETUP pages 1-3 |
| The TEMPO light, drawn pulsing once a beat at the tempo the screen shows (its own pulses are too short to read) | yes | Version 1, 23 Dec 2026: looked at on a unit: the TEMPO LED flashes at the tempo whether playing or stopped; the REC LED flashes red when REC is armed, as the page draws them |
| Which word each indicator is on the glass (inferred from the pages that light it; REVERB and COMP/EQ were guesses) | yes | Version 1, 24 Dec 2026: photos of the unit's glass beside the page's drawing: EFFECTS lights COMP/EQ, REVERB and DRUM SET together; BASS with the transposition lights OCTAVE and +1 or -1; each the same word the page lights |
| DRUMSET EDITED: lit on the DRUM SET and EFFECTS pages once the current kit has been edited (display bits 3 and 27, always together) | yes | Version 1, 25 Dec 2026: on preset kit 59, DRUM SET page 2 VOLUME, one step up and back from the page's keys: the kit's edited flag and both bits came on, and the owner saw DRUMSET EDITED lit on the glass (with PAGE, PRESET, QUANTIZE, SWING, DRUMS, DRUM SET, COMP/EQ and REVERB, the other bits on); leaving the page put it out, coming back lit it, and switching to the user bank and back undid the edit and cleared it |
| The screen's field 1 drawn on a second line under field 0 | yes | Version 1, 23 Dec 2026: photographed on a unit in STEP EDIT: field 1 (VOL 4) on a second dot-matrix line under field 0 (001/00), with A and USER beside it |
| Whether the pads or keys light up on an SR-18 | yes | Version 1, 23 Dec 2026: looked at on a unit playing and stopped: no pad lights up, and no key has a light; the only lights are REC and TEMPO by the screen |
| Which hi-hat sound each cymbal picture on pads 4-6 means (the manual doesn't say) | yes | Version 1, 23 Dec 2026: pads 4, 5, 6 played on Rock 1's kit and recorded: 125 ms, 342 ms, 729 ms long, so closed, half open, open, as the pictures show |
| Which PAGE key is up and which is down | yes | Version 1, 23 Dec 2026: the upper key (printed with an up triangle) pressed on a unit in SYSTEM SETUP: page 2 to 3, the same as code 26; 34 goes back |
| The VALUE / TEMPO dial from the page: each step one press of INC or DEC | yes | Version 1, 23 Dec 2026: turned from the page with TAP held: each step one INC or DEC, the tempo 125, 126, 127, then back |
| PLAY (PAUSE) from the page starting a song from its top | yes | Version 1, 24 Dec 2026: user song 00 stopped, PLAY (code 19) through the idle key bytes: the screen read step 000, PATT00, one beat in at 0.6 s; PLAY while playing paused it and PLAY again resumed where it paused; after STOP (20) PLAY started from step 000 again |
| Keys other than MUTE and DRUM pressed the way this page presses them (through the unit's idle key bytes) | yes | Version 1, 23 Dec 2026: every key but RECORD SETUP pressed this way from the page (23 Dec 2026), each checked by the screen read or the line-in |
| A layer's MIDI channel (SYSTEM SETUP, MIDI CH) read and changed from the Panel: the unit plays that layer from the new channel at once and reads back what was written | yes | Version 1, 25 Dec 2026: read from the unit as DRUMS 10, PERC 10, BASS 1; PERC set to 11 from the page: the unit's own SYSTEM SETUP MIDI CH page then showed PERC 11 (DRUMS 10, BASS 01), and PERC notes 60-65 sent on channel 11 sounded; with PERC set back to 10 from the page, the same notes on channel 11 were silent |
| A layer's channel changed from the Panel goes back to the saved one when the unit is switched off, unless its setup is saved on the unit | yes | Version 1, 25 Dec 2026: PERC set from 10 to 11 in working memory, as the Panel sets it (read back as 11); after the unit was switched off and on with nothing saved, it read 10 again |

The keys one by one:

| Key | On a real unit | What it did |
|---|---|---|
| PRESET/USER | yes | Version 1, 23 Dec 2026: pressed twice from the page: the pattern went to PRESET 00 (Rock 1) and back to USER 00; the PRESET / USER indicators followed |
| PATTERN/SONG, DRUM SET, EFFECTS, ERASE, SAVE/COPY, SYSTEM SETUP, REC (ENTER) | yes | Version 1, 23 Dec 2026: pressed from the page: it worked |
| Number 1, Number 2, Number 3, Number 4, Number 5, Number 6, Number 7, Number 8, Number 9, Number 0 | yes | Version 1, 23 Dec 2026: with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| DEC | yes | Version 1, 23 Dec 2026: pressed after INC twice: the pattern number went 02 to 01 |
| INC | yes | Version 1, 23 Dec 2026: pressed twice: the pattern number went 00, 01, 02 (and turned the dial while TAP was held: the tempo went 125 to 127) |
| PLAY (PAUSE) | yes | Version 1, 23 Dec 2026: pressed while playing, it paused the unit; it has started a stopped unit (a pattern after a fresh boot, and a stopped song, which it continued) |
| STOP | yes | Version 1, 23 Dec 2026: pressed while playing: the unit stopped (its run flag and the PLAY light off) |
| A | yes | Version 1, 23 Dec 2026: pressed after B: the A light and indicator back on, the pattern's A side shown |
| B | yes | Version 1, 23 Dec 2026: pressed: the B indicator lit and the pattern's B side (EMPTY) shown |
| FILL | yes | Version 1, 23 Dec 2026: pressed while playing: the fill played, then A switched to B, as the manual says |
| PAGE up | yes | Version 1, 23 Dec 2026: pressed in SYSTEM SETUP: the page number went 1, 2, 3 (MIDI CH, DRUM IN, DRUM OUT) |
| Pad 7 Tom 1, Pad 8 Tom 2, Pad 9 Tom 3, Pad 10 Crash, Pad 11 Ride, Pad 12 Bell, Pad 1 Kick, Pad 2 Snare 1, Pad 3 Snare 2, Pad 4 HiHat, Pad 5 HiHat, Pad 6 HiHat | yes | Version 1, 23 Dec 2026: pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| STEP EDIT | yes | Version 1, 23 Dec 2026: pressed: STEP EDIT lit and the step screen showed; pressed again: back to the pattern |
| PAGE down | yes | Version 1, 23 Dec 2026: pressed in SYSTEM SETUP on page 3: back to page 2 |
| TAP TEMPO | yes | Version 1, 23 Dec 2026: held from the page with the dial turned: the tempo went 125 to 127 and back (the tempo was also tapped from the page) |
| DRUM | yes | Version 1, 23 Dec 2026: pressed while MUTE was held from the page: the drum mute toggled |
| PERC | yes | Version 1, 23 Dec 2026: pressed: the PERC indicator lit in place of DRUMS; while MUTE was held, it toggled the percussion mute (PERC flashed) |
| BASS | yes | Version 1, 23 Dec 2026: pressed: the BASS and OCTAVE -1 indicators lit; while MUTE was held, it toggled the bass mute (BASS flashed) |
| PATTERN PLAY | yes | Version 1, 23 Dec 2026: pressed: PATTERN PLAY lit and the screen showed PATTERN PLAY |
| ROLL | yes | Version 1, 23 Dec 2026: held from the page while pad 1 was held: pad 1 repeated every 120 ms (1/16 at 125 BPM), recorded through the line-in |
| MUTE | yes | Version 1, 23 Dec 2026: held from the page (its held bit set), and held while DRUM was pressed: the drum mute toggled; every key byte put back |
| MUTE, held down | yes | Version 1, 23 Dec 2026: MUTE held from the page, then DRUM pressed: the drum mute toggled |
| TAP TEMPO, held down | yes | Version 1, 23 Dec 2026: held, then the dial turned: the tempo went 125 to 127 and back to 125 |
| ROLL, held down | yes | Version 1, 23 Dec 2026: held while pad 1 was held: the pad repeated at the quantize value (1/16) |
| ERASE, held down | yes | Version 1, 23 Dec 2026: held while recording, with pad 1 held: pad 1's recorded hit was erased (gone from the next three loops) |
| REC, held down | yes | Version 1, 23 Dec 2026: held, then PLAY pressed: recording started (REC light on, the metronome clicking); a pad hit was recorded and looped |
| PATTERN/SONG, held down | yes | Version 1, 23 Dec 2026: held, then PLAY pressed: the built-in demo played (PLAYING DEMO), as the manual says |
| FILL, held down | yes | Version 1, 23 Dec 2026: held past the downbeat while playing: the fill played and A came back (a short press switches to B), as the manual says |

## Your files stay yours

- **No Alesis bytes are shipped.** The firmware step builds V2.07 from *your own* copy of Alesis' 1.02 update
  file. It applies our edits and checks the result by SHA-256. The Demo unit's stock file is made in code from a
  rule.
- **Your files stay in your browser.** Backups are kept there (Help, Privacy, says what else is) and never uploaded. The page's Content-Security-Policy
  has `connect-src 'none'`, so it cannot make network requests once loaded. There are no analytics.
- Every dependency is bundled. Nothing loads from a CDN.

## Browsers

| ID | Browser | Status |
|---|---|---|
| B1 | Chrome or Edge on a desktop computer | supported. The page asks for MIDI with SysEx; allow it |
| B2 | Firefox | **untested**. Web MIDI there needs a site permission add-on |
| B3 | Safari (macOS, iOS) | not possible: Safari has no Web MIDI. The page says so and offers only the Demo unit |
| B4 | Android Chrome | **untested** |

## Labels on the page

The page labels **untested** everything not yet verified on a real unit through the browser. Each label comes off only
after that check has been done on hardware.

**XR20: detected; writes allowed, untested.** The Akai XR20 is the same LD32 board and very likely runs the same
firmware. The page reads one byte the app stores at start-up (`0x42EBE4`: 0 on an SR-18, 1 on an XR20; read from the
firmware, not yet seen on a unit) and shows the product, with the header the reply carried (a disagreement is a
warning, not a refusal). On an XR20 every step stays available, each marked untested. Its factory sounds differ, so the
stock check's built-in table (SOUNDROM V1.06d, an SR-18's) won't match: the check then uses this unit's own ROM
backup. Building V2.07 still needs Alesis' SR-18 1.02 file by SHA-256; whether the XR20's own update file is the same
is unconfirmed. One of the Demo units is an XR20.

## Develop

Needs Node 24. To regenerate the vectors you also need [uv](https://docs.astral.sh/uv/) and a checkout of jtx-remote.

```sh
npm ci
npm run dev          # http://localhost:5173 (no content policy in dev; the build adds it)
npm test
npm run build        # typecheck, then dist/
npm run vectors      # regenerate vectors/ from ../jtx-remote (or JTX_REMOTE=/path)
npm run walk         # the built page in Chrome, held to the kit's list of what every page must have (needs uv)
npm run test:browser # this page's own long jobs in Chrome: tests/browser.py
UPDATE_README=1 npx vitest run tests/claims.test.ts   # rewrite the tables of what was tried from src/claims.ts
```

The page stands on [jtx-panel-kit](https://github.com/jonnosan/jtx-panel-kit) at one fixed commit (`package.json`, `package-lock.json` and the
workflow name the same one, and a test holds them together): the MIDI ports, one request at a time, long jobs, one tab at a time, held keys, timers that
go on in a hidden tab, the log, the sender of a firmware, the installer's steps, the frame, the look and the drawing of the panel are the kit's.
No test reaches a real MIDI port: the browser tests replace `requestMIDIAccess` in every page they open.

Two kinds of test need files that are not in this repo, and are skipped without them:

| ID | Variable | What it names | What it is for |
|---|---|---|---|
| V1 | `OLD_PAGE` | a clone of this repo at version 1.0.0 (97d90a4), with its `node_modules` | `tests/golden/`: that page, run and clicked as it is, beside this one, each on a simulated unit at the end of a cable: the same bytes in the same order, no gap shorter, also with answers lost or late; and the backups of each opened, checked, gone on with and exported by the other |
| V2 | `SR18_UPDATE` | your own copy of Alesis' `ld32-app-1.02.syx` | the update and the way back in the same tests |

| ID | Path | What it is |
|---|---|---|
| D1 | `src/core/` | The V2.07 monitor: `wire.ts` (its messages), `monitor.ts` (the driver: ping, peek, poke, call, the bank latch; a list of the only addresses it may write to; after a missed answer a ping first, so that a late one is never taken for the next), `line.ts` (the driver inside the kit's session), `builds.ts` (the firmware the page knows), `meaning.ts` (every message in words, for the log), `capture.ts` (SEND OUT MIDI) |
| D2 | `src/unit.ts`, `src/model.ts` | The unit over one connection (`run`, `job`), and the page below its views: who is asked what and when, the panel's regular reading, the Demo units, the name of the backups |
| D3 | `src/panel/` | `layout.ts` (where every key sits, what may be held, what is never sent), `drawing.ts` (that as data for the kit's drawing, wide and for a phone), `keys.ts` (the kit's held keys with this unit's way to press one) |
| D4 | `src/jobs/` | What an owner can have done, each a function with an outcome in words: `backup.ts`, `soundrom.ts` (a Drum Set written, the factory sounds put back), `stock.ts` (the check before stock 1.02), `usermemory.ts`, `library.ts`, `channels.ts`, `cable.ts`; `builds.ts` and `marks.ts` (what is kept beside a backup) |
| D5 | `src/install.ts`, `src/recovery.ts`, `src/loader/` | V2.07 on and stock 1.02 back over the kit's installer; one sector put back; the loader's block format, the V2.07 edits with their SHA-256 gates, the waits |
| D6 | `src/write/` | The two small programs the page puts in the unit's RAM, and the writes with them: `stub.ts`, `sector.ts`, `install.ts`, `restore.ts`, `journal.ts`; `keys.ts`, `panel.ts` and `display.ts` (a key pressed, the screen read) |
| D7 | `src/rom/` | The ROM backup: `dumprom.ts` (the dump with its check on the unit), `dumpstore.ts` (the CLI's folder layout), `opfs.ts` and its worker (the browser's own file system), `files.ts` (one writer at a time), `sums.ts`, `transfer.ts`, `tar.ts`, `soundrom.ts` (samples, sounds, kits), `factory.ts` (the known factory sound ROM, as hashes), `buildrom.ts` (made-up ones) |
| D8 | `src/plan/`, `src/formats/` | The Drum Set builder, and the file formats |
| D9 | `src/demo.ts`, `src/sim/` | The Demo units: jtx-remote's simulated SR-18, and its pads' sounds |
| D10 | `src/tasks/` | What goes on in the page over a while, apart from its drawing, so that a job goes on whichever tab is shown: the backup, a Drum Set, what is written back, the checks |
| D11 | `src/app.tsx`, `src/views/`, `src/style.css` | The frame with its tabs, one view for each, and the few colours and shapes that are this page's own |
| D12 | `src/claims.ts` | What was tried on a unit |
| D13 | `vectors/` | Parity vectors made by `gen_vectors.py` from jtx-remote. `manifest.json` pins the commit; CI makes them again, and nothing is published if one differs |

## Credits and licence

By Jonno Downes. Built on [jtx-remote](https://github.com/jonnosan/jtx-remote) (MIT). The page bundles one library,
[Preact](https://preactjs.com/) (MIT), and our own jtx-panel-kit (MIT); it is built with [Vite](https://vite.dev/) (MIT) and
[TypeScript](https://www.typescriptlang.org/) (Apache-2.0) and tested with [Vitest](https://vitest.dev/) and
[happy-dom](https://github.com/capricorn86/happy-dom) (both MIT) and [Playwright](https://playwright.dev/) (Apache-2.0), with types from
[@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) (MIT), none of which ship in it.
The licences ship with the page as THIRD-PARTY.txt ([THIRD-PARTY.md](THIRD-PARTY.md)). MIT licence
([LICENSE](LICENSE)). Not made or endorsed by Alesis or Akai; Alesis, SR-18, Akai and XR20 are trademarks of their
owners. The page's Help lists the same.
