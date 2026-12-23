# SR-18 Librarian

A web page that talks to an Alesis SR-18 drum machine over Web MIDI, at **https://sr18.jamtronix.com**.

When it is finished it will do four jobs, all in the browser:

1. check which firmware the unit runs;
2. flash V2.07, an unofficial build of the stock 1.02 firmware that adds a SysEx memory monitor;
3. back up the 32 MB factory sound ROM;
4. put your own samples on a user Drum Set.

It is a port of the SR-18 support in [jtx-remote](https://github.com/jonnosan/jtx-remote), a Python command-line tool,
to TypeScript. The ported code sends exactly the same bytes as the Python: parity tests replay the Python's transcripts.
How the SR-18 works (the monitor, the memory map, the sound ROM, the update format) is written up in
[jtx-undocumented-midi-details/sr18](https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18).

Not made or endorsed by Alesis.

## What works now (milestone M4)

| ID | Feature | Status |
|---|---|---|
| W1 | **Check unit.** Ping the V2.07 monitor, up to 3 times. The answer is one of three: answers (with the monitor's version), error reply, or silence. The page never picks a MIDI port (you choose the in and the out) and never moves to another by itself: if the chosen port goes, the header says unplugged and everything using the unit stops; when it comes back (the same id, else exactly the same name) the page reconnects to it and checks the unit again. A real unit gets nothing but pings until it has answered as V2.07 on that connection | done; tested against the simulator only |
| W2 | **Cable self-test**, run after silence. The page sends one harmless SysEx and counts how often it comes back. With MIDI THRU on, once means the cables are OK; more than once means a loop | **untested** on a unit |
| W3 | **Panel fallback.** How to read the version on the unit itself (hold SYSTEM SETUP at power-on) | done |
| W4 | **User-memory capture.** The page listens while the unit sends SEND OUT MIDI from System Setup page 17. It keeps the dump in the tab and offers it as a `.syx` file | **untested** on a unit through the browser |
| W5 | **Demo unit.** A simulated SR-18 in the page, to try everything without hardware. Four variants: V2.07; stock with THRU on; stock with THRU off; a unit that refuses ping. Each holds a small made-up sound ROM (14 synthesised drums, made in code) and backs it up 400 times faster than a real unit. Each runs the app its memory holds (a made-up stock 1.02 or V2.07, made in code), and Download Ready (hold REC) takes firmware updates and recoveries 10 times faster than a real unit, so step 2 and Recovery can be tried whole | done |
| W6 | **Back up the factory sound ROM** (step 3). All 32 MB into this browser (its Origin Private File System), 16 KB at a time, each 128 KB sector checked against the unit's own hash and read again if it differs. Pause and resume, also after a reload; it keeps running while another view of the page is shown; progress per bank, rate and time left; the screen kept awake; one tab at a time drives the unit (the backup, an import and a live Library read each take the unit) | done against the Demo unit; **untested** on a unit through the browser |
| W7 | **Import and export a backup.** Import the folder `jtx-remote sr18 dump-rom` makes (its SHA256SUMS must pass and cover all 32 banks); download the backup as a folder or one `.tar`, in the CLI's layout | done; tested against the Demo unit and with the tests |
| W8 | **Library.** The factory samples, sounds and kits from a backup: filter, what uses what, listen, download a sample's WAV (byte for byte what `jtx-remote sr18 get-sample` writes) or a sound's WAVs. The lists need every sample's header, so a backup still being made may not open until it is finished. Reading the lists live from the unit works too, but is slow | done; checked against a real dump (498 samples, 634 sounds, 153 kits) |
| W9 | **Firmware V2.07** (step 2). Choose your own `ld32-app-1.02.syx` (read in the tab, never uploaded): its SHA-256 must be Alesis' 1.02. The page applies the four V2.07 edits, checks that the result's SHA-256 is the documented V2.07's, and offers it as a download. Then it walks you through Download Ready (switch off, hold REC, switch on) and sends the 1,707 messages paced to the MIDI line (about 3 min 15 s; the pacing keeps time when the tab is in the background, checked in headless Chrome), with progress, time left and cancel (Chrome cannot take back messages already handed to MIDI, so a cancel waits up to about a second for them to go out). Afterwards it pings for 60 s; after stock 1.02 it listens for 60 s and says if the V2.07 monitor still answers. A V2.07 file is sent as it is. **Going back to stock 1.02** puts your own stock file back, but only after the sound-ROM check (W14). Any other file is refused, and so is the Demo unit's made-up stock file on a real unit. From Download Ready until the stream and the check are over the page holds the unit (one tab; the header's Check unit and the unit and port choices are off), keeps the screen awake and asks before the tab is closed | done against the Demo unit; the built file is byte for byte jtx-remote's; **untested** on a unit through the browser |
| W10 | **Recovery.** Rebuild one 128 KB sound-ROM sector (252 to choose from, 0x80000 up) from the ROM backup in this browser, through Download Ready: for a unit that asserts at boot after a write stopped part-way. The backup must pass the same gate as every write (all 32 banks, SHA256SUMS present and every bank checked), and the Demo unit's backup is never used for a real unit. The file sent must be one whole sector of standard blocks with only the first at the sector base (a second would erase it again). The `.syx` can be downloaded and sent with another tool. The stream waits 4 s after the first block (it erases the sector) | done against the Demo unit; the `.syx` is byte for byte jtx-remote `build-recovery`'s; **untested** on a unit |
| W11 | **Write engine for step 4**. The bank builder (your WAVs onto pads, best-fit factory slots, a fixed-pitch host sound per pad, the impact lists, `restore.syx` holding the Drum Set), `install` of the sound-ROM sectors (read-modify-write, the sound directory last, a write-ahead journal in the browser's store, the foreign-dump guard), `factoryRom`, and `restore` of the user memory over the serial flash. Both RAM stubs: the old one (the default, the host latches the bank) and the absolute-offset one (it latches the bank itself; **untested** on a unit), one setting. Both, their parameters and the staging buffer sit in a stretch of RAM the firmware never uses (since jtx-remote ab2418e; their new place is **untested** on a unit), and the page refuses any poke into the app's own data block. The Demo unit runs both stubs' writes, the old stub's bank-latch hazard (a note arriving), and hears new samples only after a power-cycle | done against the Demo unit; every output byte for byte jtx-remote's (also on a real dump); **untested** on a unit through the browser |
| W12 | **4 Banks** (step 4). **4a** the unit's twelve pads as laid out on it, named as printed, with a DRUM / PERC switch (24 pads in all): click a pad to choose a WAV or drop one on it, drag a file to another pad (or "move to"); under the grid each file's size, length, rate and channels. A 16-bit PCM WAV goes in as it is; anything else (or a stereo or 44.1 kHz file, if you like) can be converted in the browser to 22050 Hz mono with WebAudio, labelled as not yet compared with jtx-remote; a file that isn't audio is refused. The Drum Set's number (U00-U99) and name (8 characters). **4b** the plan from the ROM backup in this browser: first the factory sounds that will be replaced and the kits that use them, then best fit with a per-pad override by sound name (a changed choice stays pinned) and the time (2-3 min a sector); slot ids and sectors under Details. **4c** the gate: the ROM backup passes its checks and its sound directory is the unit's (hashed on the unit first); a user-memory backup captured in this session, or an explicit skip; the unit answers on V2.07 and is stopped; the writer stub (v1, jtx-remote's default, or v2, **untested**); every other MIDI source unplugged; ERASE typed. **4d** the write: the unit's Web Lock held throughout, per-sector progress and time left, the sound-ROM sectors journalled in the browser (a stop, a closed tab, a reload or a power cut is resumed with "run it again": a sector the journal saw erased and never verified is finished whatever it holds, while any other unexplained sector still refuses the write), the unit checked stopped again before each sector and before the user memory, then the user memory, then "power-cycle" and how to choose the Drum Set. A build is kept in the browser, so a later bank or a factory restore knows its sectors. The Demo unit's backup is never used for a real unit | done against the Demo unit, end to end (the Demo unit plays the new samples only after its power-cycle); **untested** on a unit |
| W13 | **Restore.** *My user-memory backup .syx*: one captured in this session, kept in this browser, or a file chosen, checked as the unit's own restore would (anything else is refused), written into the user memory and read back. *Factory sound ROM*: compare the unit's 252 sectors with the backup (a report first), then put back the ones that differ, journalled and resumable; a backup that is not this unit's is refused before anything is written | done against the Demo unit; **untested** on a unit (V11, V12) |
| W14 | **Check the sound ROM is factory** (before going back to stock 1.02, which has no monitor: after it the sound ROM can't be put back). The unit, answering as V2.07, hashes its 252 sound-ROM sectors; the page compares them with the factory hashes it carries (`src/rom/factory-v106d.ts`: 252 hashes and the SHA-256 of the dump they came from, no ROM bytes). **The embedded set is one unit's SOUNDROM V1.06d; other sound-ROM versions are untested.** All match: the stock send is enabled. Some differ: they are listed, with Restore → Factory sound ROM to put them back first; the stock send stays locked until they are back, with no override (stock 1.02 could not put them back). Most differ (an unknown sound ROM): compared with this unit's own complete backup in the browser if there is one, otherwise sent only with STOCK typed. The unit silent (already stock, the cables, Download Ready): sent only with a tick. The Demo unit uses its own made-up set, with a button that changes a sector and one that compares with V1.06d instead | done against the Demo unit; the check is byte for byte jtx-remote `check_factory`'s; **untested** on a unit |
| W15 | **Remote panel.** Drawn as the unit's own top panel (from the reference manual's layout drawing): the screen between the REC/TEMPO lights and the VALUE / TEMPO dial (drawn, not turnable), the keys where they sit with their printed labels, the pads named as printed; RECORD SETUP drawn but disabled; at phone width the four blocks stack, each keeping its layout. The unit's screen (one 24-byte read, shown as it is; the layout past its 16th character is **untested**) and its run flag, read about 3 times a second while Live is on and the tab is shown (paused while the tab is hidden, and while another step or tab holds the unit, which the page says), and its panel keys pressed from the page as on the unit (the writer loaded into RAM once per connection; RECORD SETUP is never sent: it froze a unit twice, very likely because the writer then sat over the tables its first page jumps through; the writer has moved since, untested on a unit). The key codes are the firmware's own key numbers: STOP, PATTERN/SONG, DRUM SET, EFFECTS, ERASE, SAVE/COPY, SYSTEM SETUP and REC were tried with jtx-remote, the rest (PLAY among them) are **untested**; after PLAY or STOP the page reads the run flag and says whether the unit followed. Also: the Library's live read, the ROM backup and the stock check check the unit is not playing (the Library before, during (at most once a second) and after each live read, the TSV and sample reads too; the backup before it starts, before each bank and after each sector's hash) and refuse with a way to press STOP, since a playing unit moves the flash bank under the read and under the unit's own hash of it. Only the panel's own key codes (1..48) can be sent | done against the Demo unit; frames byte for byte jtx-remote `Panel`'s; **untested** on a unit through the browser |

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

Needs Node 22 or later. To regenerate the vectors you also need [uv](https://docs.astral.sh/uv/) and a checkout of
jtx-remote.

```sh
npm ci
npm run dev          # http://localhost:5173 (no CSP in dev; the build adds it)
npm test             # vitest: parity vectors, reassembler, monitor, dump, sound ROM, WAV, store, loader, writer, bank, the factory check, pages (step 4, Restore, the stock check and the Remote panel too)
npm run typecheck
npm run build        # dist/
npm run vectors      # regenerate vectors/ from ../jtx-remote (or JTX_REMOTE=/path)
```

| ID | Path | What it is |
|---|---|---|
| D1 | `src/core/wire.ts` | The monitor's wire codec (7-bit numbers, nibbles, frames) |
| D2 | `src/core/port.ts` | The Port interface, the Web MIDI port, the reassembler and paced sending |
| D15 | `src/core/timer.ts`, `timer-worker.ts` | Timers that keep time in a hidden tab: `sleep`, `recv`'s timeout and the paced stream's waits run on a small worker (Chrome slows a hidden page's own timers to one wake-up a second, and after five minutes hidden to one a minute), falling back to `setTimeout` without one; `yieldNow` yields without a timer while hidden. The send's hidden-tab note reports the lag it measured (`lagMeter` in `port.ts`), not an assumption |
| D3 | `src/core/monitor.ts` | The SR18 driver: ping, peek, poke, call, bank latch, NOR reads. One request at a time, plus an address allow-list (the app's data block always refused). After any timeout the next request first pings and reads past everything before that ping's reply, so a late reply is never taken for it; a peek or poke reply for another address is skipped and counted; nothing is sent again by itself (as jtx-remote's). A real unit gets nothing but pings until one has answered as V2.07 |
| D4 | `src/sim/` | The simulated SR-18 (the Demo unit), ported from jtx-remote's `sr18_sim` |
| D5 | `src/write/` | Our RAM stub: its bytes and constants, `hash16`, and the ops over the monitor (load, call, NOR and RAM hashes) |
| D6 | `src/formats/sr18file.ts`, `src/core/capture.ts` | The SEND OUT MIDI dump format and its capture |
| D8 | `src/rom/` | The ROM backup: `dumprom.ts` (the dump with its on-unit check), `dumpstore.ts` (the CLI's folder layout, in memory or in OPFS through `opfs.ts` and its worker), `sums.ts` (SHA256SUMS, the safety-copy gate), `transfer.ts` and `tar.ts` (import, export), `soundrom.ts` (samples, sounds, kits), `buildrom.ts` (synthetic sound ROMs: the tests' and the Demo unit's) |
| D9 | `src/formats/wav.ts` | WAV out, with the `smpl` chunk for a loop |
| D10 | `src/loader/` | The boot loader: `firmware.ts` (the update format, the V2.07 edits and their SHA-256 gates, which files may be sent, the Demo unit's made-up firmware), `download.ts` (recovery downloads, their check, and the paced stream) |
| D11 | `src/plan/`, `src/formats/wavread.ts`, `keymap.ts` | The bank builder: `bank.ts` (pads, slots, hosts, the Drum Set, the build's files), `slots.ts` (best fit), `impact.ts` (what changes, for the page); WAV in (`wavread.ts`, as Python's `wave` reads it, plus an opt-in WebAudio conversion to 22050 Hz mono that is not parity-checked); keymap zones and pads |
| D12 | `src/write/` (M4) | `stub.ts` (both stubs, their ops, `pokeImage`, `peekSector`), `sector.ts` (`rmwSector`), `install.ts` (`planInstall`, `install`, `factoryRom`, the foreign-dump guard), `restore.ts` (`restoreImage`, `restore`), `journal.ts` (the install's write-ahead journal) |
| D13 | `src/ui/` (M4) | `BanksView.tsx` (step 4: pads, plan, gate, write), `RestoreView.tsx` (user memory and factory ROM), `bankflow.ts` (pad files, builds kept in the browser, the unit check before a write), `WriteParts.tsx` (stub choice, the write guards, the Demo unit after a write), `CaptureCard.tsx` (SEND OUT MIDI capture), `RemotePanelView.tsx`, `PanelFace.tsx`, `panelLayout.ts` and `playing.tsx` (the Remote panel drawn as the unit's top panel, its pads reused by step 4; the refusal of a read while the unit plays) over `src/write/panel.ts` (`Panel`, `readPanel`, `UnitPlaying`, `whileStopped`, `checkedReader`) |
| D14 | `src/rom/factory.ts`, `factory-v106d.ts`, `src/ui/StockCheck.tsx` | The known factory sound ROM as sector hashes (SOUNDROM V1.06d, one unit's dump; copied from jtx-remote `sr18_factory_v106d.py`), `checkFactory` (in `src/write/install.ts`), and the check before the stock send |
| D7 | `vectors/` | Parity vectors made by `gen_vectors.py` from jtx-remote. `manifest.json` pins the commit; CI regenerates them and fails on any difference |

## Credits and licence

By Jonno. Built on [jtx-remote](https://github.com/jonnosan/jtx-remote). MIT licence ([LICENSE](LICENSE)).
Alesis and SR-18 are trademarks of their owners.
