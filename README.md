# SR-18 Librarian

A web page that drives an Alesis SR-18 drum machine over Web MIDI: **https://sr18.jamtronix.com**

![The page's Panel connected to an SR-18 on V2.07: the unit's screen live (pattern Rock 1, tempo 130), its keys, dial and pads](docs/panel.png)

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
| P1 | Start | What this is, and three ways in: your SR-18 with V2.07, still on stock firmware, or no unit (the Demo unit) |
| P2 | Panel | The unit's front panel, live: its screen and lights, its keys and dial from the page, each layer's MIDI channel; a strip with the screen and transport on every other tab |
| P3 | Sounds | Every factory sample, sound and Drum Set in the ROM backup: listen, and save as WAV |
| P4 | Drum Sets | Your own WAVs on a user Drum Set's pads, written into factory sample slots: the plan shows every factory sound and kit that changes, then the write, with the sound ROM checked against the backup first |
| P5 | Backup & restore | The 32 MB ROM backup (about 8 h over MIDI, checked against the unit's own hash sector by sector; import and export as a folder or a .tar), your patterns, songs and Drum Sets (SEND OUT MIDI) and putting them back, and the factory sound ROM put back |
| P6 | Firmware | V2.07 on, or back to stock 1.02 (after a check that the sound ROM is factory), with the risks, a save first, the stock file, Download Ready, the check that it took and what to do when nothing happens; Recovery of one sound-ROM sector |
| P7 | MIDI log | Every message both ways, with its meaning in words |
| P8 | Help | Start, controls, what V2.07 adds, firmware, limits, what was tried on a unit, nothing happens?, more, credits, privacy |

## What was tried on a unit

Everything below was done on a real SR-18 through this page. The Demo unit doesn't count. The page marks everything
else **untested** where it appears; this table and the page's labels come from one list (`src/tested.ts`).

| ID | What | Tried on a unit | How |
|---|---|---|---|
| T1 | The PRESET/USER key (code 1) pressed from the page | 2026-12-23 | pressed twice from the page: the pattern went to PRESET 00 (Rock 1) and back to USER 00; the PRESET / USER indicators followed |
| T2 | The PATTERN/SONG key (code 2) pressed from the page | 2026-12-23 | tried on a unit |
| T3 | The Number 1 key (code 3) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T4 | The Number 2 key (code 4) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T5 | The Number 3 key (code 5) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T6 | The Number 4 key (code 6) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T7 | The Number 5 key (code 7) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T8 | The DEC key (code 8) pressed from the page | 2026-12-23 | pressed after INC twice: the pattern number went 02 to 01 |
| T9 | The DRUM SET key (code 10) pressed from the page | 2026-12-23 | tried on a unit |
| T10 | The Number 6 key (code 11) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T11 | The Number 7 key (code 12) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T12 | The Number 8 key (code 13) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T13 | The Number 9 key (code 14) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T14 | The Number 0 key (code 15) pressed from the page | 2026-12-23 | with each number key, two presses chose patterns 12, 34, 56, 78, 90 and 00 (the screen's pattern number read back each time) |
| T15 | The INC key (code 16) pressed from the page | 2026-12-23 | pressed twice: the pattern number went 00, 01, 02 (and turned the dial while TAP was held: the tempo went 125 to 127) |
| T16 | The EFFECTS key (code 17) pressed from the page | 2026-12-23 | tried on a unit |
| T17 | The ERASE key (code 18) pressed from the page | 2026-12-23 | tried on a unit |
| T18 | The PLAY (PAUSE) key (code 19) pressed from the page | 2026-12-23 | pressed while playing, it paused the unit; it has started a stopped unit (a pattern after a fresh boot, and a stopped song, which it continued) |
| T19 | The STOP key (code 20) pressed from the page | 2026-12-23 | pressed while playing: the unit stopped (its run flag and the PLAY light off) |
| T20 | The A key (code 21) pressed from the page | 2026-12-23 | pressed after B: the A light and indicator back on, the pattern's A side shown |
| T21 | The B key (code 22) pressed from the page | 2026-12-23 | pressed: the B indicator lit and the pattern's B side (EMPTY) shown |
| T22 | The FILL key (code 23) pressed from the page | 2026-12-23 | pressed while playing: the fill played, then A switched to B, as the manual says |
| T23 | The SAVE/COPY key (code 24) pressed from the page | 2026-12-23 | tried on a unit |
| T24 | The SYSTEM SETUP key (code 25) pressed from the page | 2026-12-23 | tried on a unit |
| T25 | The PAGE up key (code 26) pressed from the page | 2026-12-23 | pressed in SYSTEM SETUP: the page number went 1, 2, 3 (MIDI CH, DRUM IN, DRUM OUT) |
| T26 | The Pad 7 Tom 1 key (code 27) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T27 | The Pad 8 Tom 2 key (code 28) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T28 | The Pad 9 Tom 3 key (code 29) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T29 | The Pad 10 Crash key (code 30) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T30 | The Pad 11 Ride key (code 31) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T31 | The Pad 12 Bell key (code 32) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T32 | The STEP EDIT key (code 33) pressed from the page | 2026-12-23 | pressed: STEP EDIT lit and the step screen showed; pressed again: back to the pattern |
| T33 | The PAGE down key (code 34) pressed from the page | 2026-12-23 | pressed in SYSTEM SETUP on page 3: back to page 2 |
| T34 | The Pad 1 Kick key (code 35) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T35 | The Pad 2 Snare 1 key (code 36) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T36 | The Pad 3 Snare 2 key (code 37) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T37 | The Pad 4 HiHat key (code 38) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T38 | The Pad 5 HiHat key (code 39) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T39 | The Pad 6 HiHat key (code 40) pressed from the page | 2026-12-23 | pressed from the page: each of the 12 pads sounded once, recorded through the line-in (on a user kit and on Rock 1's) |
| T40 | The REC (ENTER) key (code 41) pressed from the page | 2026-12-23 | tried on a unit |
| T41 | The TAP TEMPO key (code 42) pressed from the page | 2026-12-23 | held from the page with the dial turned: the tempo went 125 to 127 and back (Jonno also tapped the tempo from the page) |
| T42 | The DRUM key (code 43) pressed from the page | 2026-12-23 | pressed while MUTE was held from the page: the drum mute toggled |
| T43 | The PERC key (code 44) pressed from the page | 2026-12-23 | pressed: the PERC indicator lit in place of DRUMS; while MUTE was held, it toggled the percussion mute (PERC flashed) |
| T44 | The BASS key (code 45) pressed from the page | 2026-12-23 | pressed: the BASS and OCTAVE -1 indicators lit; while MUTE was held, it toggled the bass mute (BASS flashed) |
| T45 | The PATTERN PLAY key (code 46) pressed from the page | 2026-12-23 | pressed: PATTERN PLAY lit and the screen showed PATTERN PLAY |
| T46 | The ROLL key (code 47) pressed from the page | 2026-12-23 | held from the page while pad 1 was held: pad 1 repeated every 120 ms (1/16 at 125 BPM), recorded through the line-in |
| T47 | The MUTE key (code 48) pressed from the page | 2026-12-23 | held from the page (its held bit set), and held while DRUM was pressed: the drum mute toggled; every key byte put back |
| T48 | MUTE held down from the page | 2026-12-23 | MUTE held from the page, then DRUM pressed: the drum mute toggled |
| T49 | TAP TEMPO held down from the page | 2026-12-23 | held, then the dial turned: the tempo went 125 to 127 and back to 125 |
| T50 | ROLL held down from the page | 2026-12-23 | held while pad 1 was held: the pad repeated at the quantize value (1/16) |
| T51 | ERASE held down from the page | 2026-12-23 | held while recording, with pad 1 held: pad 1's recorded hit was erased (gone from the next three loops) |
| T52 | REC held down from the page | 2026-12-23 | held, then PLAY pressed: recording started (REC light on, the metronome clicking); a pad hit was recorded and looped |
| T53 | PATTERN/SONG held down from the page | 2026-12-23 | held, then PLAY pressed: the built-in demo played (PLAYING DEMO), as the manual says |
| T54 | FILL held down from the page | 2026-12-23 | held past the downbeat while playing: the fill played and A came back (a short press switches to B), as the manual says |
| T55 | The cable test: one harmless SysEx that the SR-18 echoes back while its MIDI THRU is on | 2026-12-23 | its exact message sent to a unit: echoed once with MIDI THRU on, not at all with it off (THRU set from the page's keys) |
| T56 | A connected unit that stops answering is noticed (two checks in a row unanswered), checked again every few seconds by itself, and taken up again on the same port when it answers | 2026-12-25 | the unit switched off for about 15 s while the page was on Backup & restore: the status line said it had stopped answering and the strip went away, and 13 s after it was switched on again the status line was back on V2.07 with the strip, with nothing pressed on the page |
| T57 | Putting V2.07 on a stock unit from the browser: built from Alesis' 1.02 update file and sent through Download Ready | 2026-12-24 | V2.07 built in the page from Alesis' 1.02 file (SHA-256 checked) and sent to a unit running stock 1.02 through Download Ready (counter ended at 447k); after a power-cycle the monitor answered V2.07 |
| T58 | Going back to stock 1.02 from the browser | 2026-12-24 | after the page's factory check (252/252 sectors), stock 1.02 sent through Download Ready (1,707 messages, about 3.5 min); after a power-cycle SYSTEM SETUP at power-on showed V1.02 and the monitor stayed silent for 60 s |
| T59 | A V2.07 firmware send keeps the patterns, songs and Drum Sets in the unit's user memory | 2026-12-25 | user memory written back from a capture, then a whole V2.07 send through Download Ready, then SEND OUT MIDI again: the new capture is byte-identical to the one written (730 packets, the same SHA-256) |
| T60 | What sending stock 1.02 (going back) does to the patterns, songs and Drum Sets in the unit's user memory | 2026-12-25 | stock 1.02 sent from the page to a unit on V2.07: a SEND OUT MIDI capture under stock was the same 63,541 bytes as the one taken just before, but for the header's firmware version (V1.02 for V2.07); after V2.07 was sent again, a third capture was identical to the first |
| T61 | A recovery from the browser: one sound-ROM sector rebuilt through Download Ready | 2026-12-24 | sector 0x0480000 rebuilt from the ROM backup and sent through Download Ready (683 blocks, about 1.5 min); the unit's counter ended at 4735k with no checksum error; after a power-cycle V2.07 booted and all 252 sectors matched the backup |
| T62 | Whether the boot loader minds long gaps between messages, when the browser slows a tab in the background | 2026-12-24 | a recovery of one sector sent with a 1.2 s pause after every 20 blocks and one 15 s pause halfway (a background tab's timers slow to about 1 s): the counter ended at 4735k, no checksum error, and after a power-cycle all 252 sectors matched the backup |
| T63 | The factory-sound backup's check of each sector against the unit's own hash | 2026-12-23 | bank 00 backed up through the page (1 MB, about 17 min over a USB MIDI interface): all 8 sectors matched the unit's own hash, and each equals the same sector read another way (the boot loader dump, the V2.07 app image, the CLI dump, or the sectors an earlier install wrote) |
| T64 | Sending firmware again after a send that stopped half-way | 2026-12-25 | a V2.07 send cancelled from the page after 570 of 1,707 messages: the unit showed Download 234K, then started to a blank screen; switched on with REC held it showed Download Ready, and a whole send then ended at 447k and the unit answered as V2.07. (That send left 64 bytes at a flash sector boundary unwritten, which another whole send put right: a separate fault, now checked for after every send) |
| T65 | The page's check after a V2.07 send that every byte of the firmware is on the unit: the app's flash hashed on the unit 128 KB at a time (writer v2, RAM only) against the V2.07 the page sent | 2026-12-25 | the page's step 4 after a V2.07 send from the page (stock 1.02 to V2.07, the counter ended at 447k): "the unit runs V2.07", then "Every byte of V2.07 is on the unit". The same check run on the unit from the page's source, against a copy of the image with one byte changed, named that one 128 KB piece |
| T66 | The factory-sound backup's rate over hours in a browser tab | 2026-12-24 | a whole 32 MB backup in a Chrome tab kept in front, over a USB MIDI interface: 1.12 KB/s, steady hour by hour, about 8 h 10 min of reading, with one pause and resume on the way; every sector matched the unit's own hash and all 32 banks equal the CLI dump's |
| T67 | Capturing a user-memory backup (the unit's SEND OUT MIDI) in the browser | 2026-12-23 | the page listened while the unit sent SEND OUT MIDI (SYSTEM SETUP page 17, REC): 730 packets, the count matching the end message |
| T68 | What a unit names in a SEND OUT MIDI dump's header: the firmware's version, then the sound ROM's | 2026-12-23 | a V2.07 unit's dump header names V2.07 and V1.06d: the firmware, then the sound ROM (V1.02 units name V1.02 and V1.06d) |
| T69 | Restoring patterns, songs and Drum Sets (user memory) from a captured backup, with its checks before the write | 2026-12-23 | a SEND OUT MIDI capture (730 packets) written from the page and read back; after a power-cycle the unit sent its user memory again, byte for byte the file that was written |
| T70 | Putting the factory sound ROM back from a ROM backup: the compare, then the sectors that differ rewritten | 2026-12-24 | 57 sectors of a bank install put back from the page with writer v1 (the override, PUT BACK 57), each verified by the unit's hash; after a power-cycle the compare found all 252 sectors equal to the backup |
| T71 | Flash writer v2: absolute offsets, the bank selected by the writer itself with interrupts off | 2026-12-24 | a Drum Set of three samples written with writer v2 (4 sectors, each verified by the unit's hash), then put back with it; after a power-cycle the pads played the written samples and the compare read all 252 sectors equal |
| T72 | The flash writers at their current place in RAM (moved out of the app's data block on 23 Dec 2026) | 2026-12-23 | v1 at 0x1FD000 and v2 at 0x1FC000 loaded and run on a unit: 256 KB staged through v1 and 32 KB through v2, each checked by the unit's hash; all 252 sound-ROM sectors hashed by both, equal sector for sector; one sector read through each, equal byte for byte (no erase or program run) |
| T73 | Stereo WAVs, or rates other than 22050 Hz, written to a pad as they are (rates play at their pitch; stereo does not, and is refused) | 2026-12-24 | a mono 11025 Hz WAV played at its own pitch (1500 Hz, 309 ms); a stereo 44.1 kHz WAV (L 660 / R 880 Hz) played at half pitch with both channels mixed (330 + 440 Hz in both outputs): stereo is now refused until converted |
| T74 | A sample written from the browser playing after a power-cycle | 2026-12-24 | 3 tone WAVs (440 Hz / 1 kHz / 2.5 kHz, 400/300/200 ms) built into a Drum Set and written from the page (4 sectors, writer v1); after a power-cycle DRUM pads 1-3 played them over line-in: 440/1000/2500 Hz, 409/309/209 ms |
| T75 | A Drum Set written without its user pattern and song (the minimal image) | 2026-12-24 | the same Drum Set written as setup and Drum Set only (10 blocks, through the user-memory restore); after a power-cycle user Drum Set 000 was there and its pads sounded the same as with the full image (levels and lengths equal, correlation 0.99-1.00) |
| T76 | A written Drum Set's empty pads at level 0 | 2026-12-24 | the same Drum Set's 9 empty DRUM pads played over line-in: all at the noise floor |
| T77 | The screen's indicators and the lights, read from where the firmware keeps them (found off line in its code) | 2026-12-23 | each indicator and light read through the page followed the key that sets it: DRUMS / PERC / BASS (flashing when muted), A / B / FILL, PRESET / USER, PATTERN PLAY, STEP EDIT, SETUP + SYSTEM + PAGE, the PLAY and REC lights |
| T78 | How the unit lays out the screen's characters past the 16th | 2026-12-23 | the pattern number and tempo (or page number) after the 16th character read back as each key changed them: PATTERN 00-90, tempo 125-127, SYSTEM SETUP pages 1-3 |
| T79 | The TEMPO light, drawn pulsing once a beat at the tempo the screen shows (its own pulses are too short to read) | 2026-12-23 | looked at on a unit: the TEMPO LED flashes at the tempo whether playing or stopped; the REC LED flashes red when REC is armed, as the page draws them |
| T80 | Which word each indicator is on the glass (inferred from the pages that light it; REVERB and COMP/EQ were guesses) | 2026-12-24 | photos of the unit's glass beside the page's drawing: EFFECTS lights COMP/EQ, REVERB and DRUM SET together; BASS with the transposition lights OCTAVE and +1 or -1; each the same word the page lights |
| T81 | DRUMSET EDITED: lit on the DRUM SET and EFFECTS pages once the current kit has been edited (display bits 3 and 27, always together) | 2026-12-25 | on preset kit 59, DRUM SET page 2 VOLUME, one step up and back from the page's keys: the kit's edited flag and both bits came on, and the owner saw DRUMSET EDITED lit on the glass (with PAGE, PRESET, QUANTIZE, SWING, DRUMS, DRUM SET, COMP/EQ and REVERB, the other bits on); leaving the page put it out, coming back lit it, and switching to the user bank and back undid the edit and cleared it |
| T82 | The screen's field 1 drawn on a second line under field 0 | 2026-12-23 | photographed on a unit in STEP EDIT: field 1 (VOL 4) on a second dot-matrix line under field 0 (001/00), with A and USER beside it |
| T83 | Whether the pads or keys light up on an SR-18 | 2026-12-23 | looked at on a unit playing and stopped: no pad lights up, and no key has a light; the only lights are REC and TEMPO by the screen |
| T84 | Which hi-hat sound each cymbal picture on pads 4-6 means (the manual doesn't say) | 2026-12-23 | pads 4, 5, 6 played on Rock 1's kit and recorded: 125 ms, 342 ms, 729 ms long, so closed, half open, open, as the pictures show |
| T85 | Which PAGE key is up and which is down | 2026-12-23 | the upper key (printed with an up triangle) pressed on a unit in SYSTEM SETUP: page 2 to 3, the same as code 26; 34 goes back |
| T86 | The VALUE / TEMPO dial from the page: each step one press of INC or DEC | 2026-12-23 | turned from the page with TAP held: each step one INC or DEC, the tempo 125, 126, 127, then back |
| T87 | PLAY (PAUSE) from the page starting a song from its top | 2026-12-24 | user song 00 stopped, PLAY (code 19) through the idle key bytes: the screen read step 000, PATT00, one beat in at 0.6 s; PLAY while playing paused it and PLAY again resumed where it paused; after STOP (20) PLAY started from step 000 again |
| T88 | Keys other than MUTE and DRUM pressed the way this page presses them (through the unit's idle key bytes) | 2026-12-23 | every key but RECORD SETUP pressed this way from the page (23 Dec 2026), each checked by the screen read or the line-in |
| T89 | A layer's MIDI channel (SYSTEM SETUP, MIDI CH) read and changed from the Panel: the unit plays that layer from the new channel at once and reads back what was written | 2026-12-25 | read from the unit as DRUMS 10, PERC 10, BASS 1; PERC set to 11 from the page: the unit's own SYSTEM SETUP MIDI CH page then showed PERC 11 (DRUMS 10, BASS 01), and PERC notes 60-65 sent on channel 11 sounded; with PERC set back to 10 from the page, the same notes on channel 11 were silent |
| T90 | A layer's channel changed from the Panel goes back to the saved one when the unit is switched off, unless its setup is saved on the unit | 2026-12-25 | PERC set from 10 to 11 in working memory, as the Panel sets it (read back as 11); after the unit was switched off and on with nothing saved, it read 10 again |

Not tried on a unit yet (marked untested on the page):

| ID | What |
|---|---|
| U1 | Firefox's Web MIDI, which it keeps behind a site permission |
| U2 | An Akai XR20: recognised by its product byte, and every step of this page on it |
| U3 | Putting V2.07 on a unit that runs stock V1.01 |
| U4 | Sound-ROM versions other than SOUNDROM V1.06d (the one the built-in factory table is from) |

## Your files stay yours

- **No Alesis bytes are shipped.** The firmware step builds V2.07 from *your own* copy of Alesis' 1.02 update
  file. It applies our edits and checks the result by SHA-256. The Demo unit's stock file is made in code from a
  rule.
- **Your files stay in your browser.** ROM dumps and backups are never uploaded. The page's Content-Security-Policy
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
firmware. Check unit reads one byte the app stores at start-up (`0x42EBE4`: 0 on an SR-18, 1 on an XR20; read from the
firmware, not yet seen on a unit) and shows the product, with the header the reply carried (a disagreement is a
warning, not a refusal). On an XR20 every step stays available, each marked untested. Its factory sounds differ, so the
stock check's built-in table (SOUNDROM V1.06d, an SR-18's) won't match: the check then uses this unit's own ROM
backup. Building V2.07 still needs Alesis' SR-18 1.02 file by SHA-256; whether the XR20's own update file is the same
is unconfirmed. The Demo units include an XR20.

## Develop

Needs Node 24. To regenerate the vectors you also need [uv](https://docs.astral.sh/uv/) and a checkout of jtx-remote.

```sh
npm ci
npm run dev          # http://localhost:5173 (no content policy in dev; the build adds it)
npm test
npm run build        # typecheck, then dist/
npm run vectors      # regenerate vectors/ from ../jtx-remote (or JTX_REMOTE=/path)
UPDATE_README=1 npx vitest run tests/readme-claims.test.ts   # rewrite the tested tables from src/tested.ts
```

The page stands on [jtx-panel-kit](https://github.com/jonnosan/jtx-panel-kit) at one fixed commit (`package.json`, `package-lock.json` and the
workflow name the same one, and a test holds them together): the MIDI ports, one request at a time, long jobs, one tab at a time, held keys, timers that
go on in a hidden tab, the log, the sender of a firmware and the installer's steps are the kit's.

Two kinds of test need files that are not in this repo, and are skipped without them:

| ID | Variable | What it names | What it is for |
|---|---|---|---|
| V1 | `OLD_PAGE` | a clone of this repo at version 1.0.0 (97d90a4), with its `node_modules` | `tests/golden/`: that page, run and clicked as it is, beside this one, each on a simulated unit at the end of a cable: the same bytes in the same order, no gap shorter, also with answers lost or late; and the backups of each opened, checked, gone on with and exported by the other |
| V2 | `SR18_UPDATE` | your own copy of Alesis' `ld32-app-1.02.syx` | the update and the way back in the same tests |

| ID | Path | What it is |
|---|---|---|
| D1 | `src/core/` | The V2.07 monitor: `wire.ts` (its messages), `monitor.ts` (the driver: ping, peek, poke, call, the bank latch; a list of the only addresses it may write to; after a missed answer a ping first, so that a late one is never taken for the next), `line.ts` (the driver inside the kit's session), `builds.ts` (the firmware the page knows), `meaning.ts` (every message in words, for the log), `capture.ts` (SEND OUT MIDI) |
| D2 | `src/unit.ts`, `src/model.ts` | The unit over one connection (`run`, `job`), and the page below its views: who is asked what and when, the panel's regular reading, the Demo units, the name of the backups |
| D3 | `src/panel/` | `layout.ts` (the panel as drawn: every key, what may be held, what is never sent), `keys.ts` (the kit's held keys with this unit's way to press one) |
| D4 | `src/jobs/` | What an owner can have done, each a function with an outcome in words: `backup.ts`, `soundrom.ts` (a Drum Set written, the factory sounds put back), `stock.ts` (the check before stock 1.02), `usermemory.ts`, `library.ts`, `channels.ts`, `cable.ts`; `builds.ts` and `marks.ts` (what is kept beside a backup) |
| D5 | `src/install.ts`, `src/recovery.ts`, `src/loader/` | V2.07 on and stock 1.02 back over the kit's installer; one sector put back; the loader's block format, the V2.07 edits with their SHA-256 gates, the waits |
| D6 | `src/write/` | The two small programs the page puts in the unit's RAM, and the writes with them: `stub.ts`, `sector.ts`, `install.ts`, `restore.ts`, `journal.ts`; `keys.ts`, `panel.ts` and `display.ts` (a key pressed, the screen read) |
| D7 | `src/rom/` | The ROM backup: `dumprom.ts` (the dump with its check on the unit), `dumpstore.ts` (the CLI's folder layout), `opfs.ts` and its worker (the browser's own file system), `files.ts` (one writer at a time), `sums.ts`, `transfer.ts`, `tar.ts`, `soundrom.ts` (samples, sounds, kits), `factory.ts` (the known factory sound ROM, as hashes), `buildrom.ts` (made-up ones) |
| D8 | `src/plan/`, `src/formats/` | The Drum Set builder, and the file formats |
| D9 | `src/demo.ts`, `src/sim/` | The Demo units: jtx-remote's simulated SR-18, and its pads' sounds |
| D10 | `vectors/` | Parity vectors made by `gen_vectors.py` from jtx-remote. `manifest.json` pins the commit; CI makes them again, and nothing is published if one differs |

## Credits and licence

By Jonno Downes. Built on [jtx-remote](https://github.com/jonnosan/jtx-remote) (MIT). The page bundles one library,
[Preact](https://preactjs.com/) (MIT), and our own jtx-panel-kit (MIT); it is built with [Vite](https://vite.dev/) (MIT) and
[TypeScript](https://www.typescriptlang.org/) (Apache-2.0) and tested with [Vitest](https://vitest.dev/) and
[happy-dom](https://github.com/capricorn86/happy-dom) (both MIT), with types from
[@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/node) (MIT), none of which ship in it.
The licences ship with the page as THIRD-PARTY.txt ([THIRD-PARTY.md](THIRD-PARTY.md)). MIT licence
([LICENSE](LICENSE)). Not made or endorsed by Alesis or Akai; Alesis, SR-18, Akai and XR20 are trademarks of their
owners. The page's Help lists the same.
