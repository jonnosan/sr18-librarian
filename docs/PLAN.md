# SR-18 Librarian: the plan

A sample librarian for the Alesis SR-18, as a static web page at sr18.jamtronix.com that drives the unit over
Web MIDI. This is the design it is built to, kept as written when it was agreed (22 Dec 2026), with progress
marked. The page's own README says what works today.

**Version 2 (28 Dec 2026)** moved the page onto the shared kit [jtx-panel-kit](https://github.com/jonnosan/jtx-panel-kit): new views and a new layer
between them and the device code, which stayed. The module names of the page's own side below (`ui/...`, `core/port.ts`) are version 1's; the README's table
has what is there now.

## Context

jtx-remote (public, Python CLI) can already drive an Alesis SR-18 running our V2.07 monitor firmware:
- build and send V2.07 from the user's own stock 1.02 update;
- dump the 32 MB factory sound ROM;
- swap the user's samples into factory slots and write user memory;
- restore the factory ROM, or recover a single sector through the boot loader.

All of that needs Python, a terminal and a MIDI backend. The goal is a static web page that walks an SR-18
owner through four jobs in the browser, over WebMIDI:
1. check the firmware version;
2. flash V2.07;
3. back up the factory sound ROM;
4. build a bank from their own samples and upload it.

**Decisions (22 Dec 2026):**

| ID | Decision |
|---|---|
| A1 | A new public repo, `jonnosan/sr18-librarian`, served by GitHub Pages at **sr18.jamtronix.com** (a CNAME) |
| A2 | jtx-remote's SR-18 code is ported to async TypeScript, and the port must produce exactly the same bytes as the Python |
| A3 | Full-librarian scope |
| A4 | Factory slots are picked by best fit, and the user can override the choice |
| A5 | A "bank" is a full user Drum Set: writing it **replaces all user memory**, after offering a backup |

jtx-remote's charter ("not a librarian GUI") stays as it is; the new repo credits it.

**Constraints:**
- No Alesis bytes are shipped. V2.07 is our delta, applied to the user's own file and checked by SHA-256.
- Dumps stay in the user's browser.
- The footer says "Jonno Downes" (since 26 Dec 2026).
- A text mockup with real numbers comes before any code.

## What gets ported

The Python reference was jtx-remote `ed21a50` when this was planned; parity is enforced against the commit pinned
in `vectors/manifest.json` (M1: `ef80fe2`, which has U1, U3, U7, U8 and U9; M2: `76e411e`, which adds U4; M3: `0873d91`,
which adds U2; M4: `ff118e9`, which adds U5, U6 and U10, then `2e2779a`: the guard takes a journal's part-written sectors and a stopped `was` build's pieces; then `804cb01`, which adds U11, and `05ce26a`: a differing sector is hashed again before it counts).

| ID | TS module | Python source |
|---|---|---|
| P1 | `core/wire.ts` (v7, nibbles, frame, parse) | `devices/sr18.py:93-129` |
| P2 | `core/port.ts`: WebMIDI port (see below) | `core/midi.py` (Port interface) |
| P3 | `core/monitor.ts`: SR18 class (version, peek, poke, call, selectBank, readFlash) | `sr18.py:136-263` |
| P4 | `write/stub.ts`, `sector.ts`, `install.ts` (FLASHWRITE, `op`, `hash16`, `pokeImage`, `rmwSector`, `planInstall`, `install`, `factoryRom`, `dumpRom`) | `sr18_writer.py:38-321` |
| P5 | `write/restore.ts` (restore over OP_SF_WRITE, then read back) | `sr18_writer.py:329-381` |
| P6 | `rom/soundrom.ts`, `rom/dumpstore.ts` (OPFS, the CLI's `bank_NN.bin` / `.part` / `SHA256SUMS` layout), `rom/sums.ts` (`safetyCopy`) | `sr18_soundrom.py`, `sr18_cli.py:144-170`, `sr18_download.py:135` |
| P7 | `loader/firmware.ts`, `loader/download.ts` | `sr18_firmware.py`, `sr18_download.py` |
| P8 | `formats/sr18file.ts`: the restore subset (K1 packing, packets, drum-kit and setup files, `check_image`) | `formats/sr18file.py:58-290, 529-588` |
| P9 | `formats/wav.ts` (RIFF in, WAV out with `smpl`), `formats/keymap.ts` (zone, descriptor), `plan/slots.ts`, `plan/impact.ts` | `_wav.py`, `sample_blob` `:162`, `songkit/build.py:25-53` and its pad/kit code, `songkit/slots.py:26-46`, `sr18_cli.py:93` |
| P10 | `sim/` | see "Simulator" below |

The estimate is about 2,500 lines of TypeScript plus about 500 for the simulator.

**Stack:** Vite + TypeScript + Preact + vitest. Every dependency is bundled; nothing loads from a CDN. The CSP sets
`connect-src 'none'`, and there are no analytics.

**The WebMIDI port**
- Opening and port choice:
  - `requestMIDIAccess({sysex:true})`;
  - the user picks the in and out ports separately.
- Receiving:
  - a reassembler strips real-time bytes found inside a SysEx and joins split messages;
  - a promise mutex keeps one request outstanding;
  - the peek echo and poke-sum checks are kept.
- Arithmetic:
  - `fromV7` and `hash16` use unsigned arithmetic (`Math.imul`, `>>>0`);
  - `hash16` throws on an odd length, as Python does.
- Pacing:
  - timestamped `output.send(msg, ts)`, scheduled no more than about 1 s ahead;
  - the waits run on a timer worker (`src/core/timer.ts`), which a hidden tab does not throttle;
  - each message at max(now, the previous one's time + its wait), so a late timer (no worker, a machine that slept) never bunches them;
  - cancel stops the scheduling, calls `clear()` where there is one (Chrome has none) and settles only once what was handed over has gone out.
- Transport limits:
  - an address allow-list: the latch, the stub and its parameters `0x425D00`–`0x426010`, the staging gap `0x1F35B8`–`0x200000`, and the Setup bytes;
  - the 6-poke rule is enforced;
  - key 9 is refused;
  - the UI has no raw peek or poke.
- Long jobs take:
  - a Wake Lock;
  - a Web Lock (one tab drives the unit);
  - `storage.persist()`;
  - a `beforeunload` warning.
- Browsers:
  - Chrome or Edge on the desktop;
  - Firefox is labelled untested;
  - Safari gets a hard stop.

**Parity**
- `vectors/gen_vectors.py` runs against pinned jtx-remote and records the commit in `vectors/manifest.json`.
- CI regenerates the vectors and fails on any diff. The vectors cover:
  - the codec;
  - `hash16`;
  - frame-by-frame transcripts plus final NOR and serial-flash SHA-256s for version, `readFlash` across a bank, `dumpRom` of one bank, install with and without `was`, `factoryRom`, `checkFactory` and restore;
  - recovery `.syx`;
  - `restore.syx` for a built Drum Set;
  - `applyEdits` on a synthetic image.

**Simulator**
- A wire-level fake that runs the stub ops: FakeSR18's framing plus the writer test Fake's NOR and serial-flash ops.
- It is written in Python first, as a test helper in jtx-remote (it produces the goldens), then ported to TS.
- In the page it is a "Demo unit" port choice, so every wizard can be tried with no hardware.

## Upstream fixes in jtx-remote first

These were found in the design review; each was checked in the code.

Done for M1 (in jtx-remote `8dbaf3e`, pinned at `ef80fe2`): U1, U3, U7, U8 (the simulator; the vector script lives here, in
`vectors/gen_vectors.py`), U9. Done for M2 (jtx-remote `76e411e`): U4. Done for M3 (jtx-remote `0873d91`): U2. Done for M4 (jtx-remote `ff118e9`): U5, U6 (the absolute-offset stub,
untested on a unit; the old stub stays the default until V9 has run), U10.

M2 is built (22 Dec 2026): `dumpRom` with the on-unit check per sector, the OPFS store, import, export and the
Library, all tried against the Demo unit; V4 and V5 are still to be run on a unit.

M4's pages are built (22 Dec 2026): step 4 (pads, plan and impact, the gate, the journalled write, resume) and
Restore (a user-memory .syx, and the factory sound ROM: report, then put back, resumable; M5's `factoryRom` page, done early), run end to end against the
Demo unit in headless Chrome. The RAM staging bench and V8-V11 are still to come.

M4's write engine was built first (22 Dec 2026), without its pages: the bank builder, install (both stubs, the foreign-dump
guard, a write-ahead journal), factoryRom and restore, ported with parity vectors for every frame and output file, and
run end to end against the Demo unit (plan, install, restore, power-cycle, the new samples in the host sounds and the
Drum Set in user memory). On a real dump the page's builder gives the CLI's files byte for byte. The pages, the RAM
staging bench and V8-V11 are still to come.

The stock check is built (23 Dec 2026): before step 2 offers stock 1.02, the unit hashes its 252 sound-ROM sectors and the page compares them with the embedded SOUNDROM V1.06d hashes (U11; one unit's set, other versions untested), with the four outcomes (match, edits, unknown sound ROM, silent) tried against the Demo unit; V13 is still to be run on a unit.

M3 is built (22 Dec 2026): step 2 (V2.07 from the user's stock file, Download Ready, the paced stream, the 60 s ping,
and back to stock) and Recovery (one sector from the backup in the browser), both tried against the Demo unit, whose
boot loader is ported from jtx-remote's simulator. The V2.07 built from a real stock file and a recovery `.syx` built
from a real dump were checked byte for byte against the CLI's, off line. V6 and V7 are still to be run on a unit.

| ID | Fix | Where |
|---|---|---|
| U1 | `DumpReader` globs `bank_*.bin.part`, but `dump_rom` writes `bank_NN.part`, so a partial dump is never read | `sr18_soundrom.py:65` |
| U2 | `build-recovery` accepts a dump with no `SHA256SUMS`, because `verify_sha256sums` returns True when the file is absent; require `_safety_copy` | `sr18_cli.py:182` |
| U3 | `version()` folds an ERROR reply into `None`; report three states (answer, error, silence) | `sr18.py:177` |
| U4 | Check the dump on the unit: compare the unit's `OP_HASH` with `hash16` of the received bytes for each 128 KB sector, and re-read on a mismatch (peek replies carry no checksum) | `dump_rom` |
| U5 | Guard against a foreign dump: stop if more sectors differ than the known builds explain, and list them | `install` `:240-249` |
| U6 | **The bank latch.** `rmw_sector` sends the stub a bank-relative offset after `select_bank` (`:133-139`), and "playing a sample re-latches the bank". A stray note could therefore erase the same offset in another bank, and bank 0's low sectors hold the boot loader. The fix: a stub that takes the **absolute** offset, sets the latch itself with IRQs masked, and refuses anything below `0x80000`. Until that has run on the unit, the web install requires `running()` false and every other MIDI source unplugged, and re-hashes before each erase | the stub's source, `rmw_sector` |
| U7 | Split `build_v207` into `apply_edits` plus the SHA checks, so it can be tested without Alesis bytes | `sr18_firmware.py:69` |
| U8 | Add the merged Python simulator and `gen_vectors.py` | `tests/` |
| U9 | Correct the docstrings: the sector is 128 KB, not "64 KB" | `sr18_soundrom.py` |
| U11 | **Back to stock 1.02 only over a factory sound ROM** (Jonno, 23 Dec 2026). Stock 1.02 has no monitor, so the sound ROM can't be put back after the revert. `check_factory`: each sound-ROM sector hashed on the unit (the sweep `factory_rom` uses) against embedded factory hashes, no dump needed; most sectors differing means an unknown sound ROM, not edits. The embedded set is **one unit's SOUNDROM V1.06d**; other versions untested. CLI `sr18 check-factory`, and `firmware-send` of stock refuses unless it passes (`--rom-not-factory-ok`) | `sr18_factory`, `sr18_writer.check_factory`, `sr18_cli` |
| U10 | A `bank` builder: user WAVs → slots → re-pointed host sounds (keymaps) → one user Drum Set (24 pads) → `restore.syx` | a slim, numpy-free version of `songkit/build.py`'s kit path |

Every fix follows jtx-remote's own rules (tests; public commits as "Jonno Downes <jonnosan@gmail.com>").

## Milestones

Each milestone ends with something to try on a unit.

| ID | Milestone | Contents | Try |
|---|---|---|---|
| M0 | **Mockups and DNS** | Text mockups of the four wizards, the impact screen and the backup/wipe warning, with real numbers: 498 samples, 634 sounds, 102 kits, 252 sound-ROM sectors; the dump at about 6 h (about 11.5 min per bank); the flash at about 4 min; an install plan of "N sectors, about M min, these factory sounds and kits change". Create the repo and the Pages site, and the `sr18` CNAME | Approve the flows before any code is written |
| M1 | **Core, simulator, F1 version check** | U1, U3, U7, U8 upstream. `wire`, `port`, `monitor` and the simulator, with parity vectors in CI. **F1:** see "Version check" below | Open sr18.jamtronix.com, pick ports, and get the version answer |
| M2 | **F3 factory-ROM backup and browser** | U4. `dumpRom` into OPFS: 16 KB pieces, flushed, resumable, ETA, on-unit hash per sector, `SHA256SUMS`. Export as a folder (or tar), and import a CLI dump (sums and all 32 banks checked). Browse, audition and WAV-export samples, sounds and kits, from the dump or live | Dump one bank and compare it with the CLI dump; import the existing full dump and browse it |
| M3 | **F2 flash V2.07, plus recovery** | The user loads their own `ld32-app-1.02.syx`: check the stock SHA, `applyEdits`, check the V2.07 SHA. Download Ready walkthrough (hold REC at power-on), paced stream, then ping retries for 60 s. Revert to stock 1.02 on the same screen. Recovery wizard: `buildSectorDownload` from a verified dump, then the stream | Flash 1.02 and then V2.07 again; build a recovery `.syx` byte-identical to the CLI's |
| M4 | **F4 bank builder** | U5, U6, U10, and a RAM-only staging bench run first. See "Bank builder" below | Install a small test kit, power-cycle, play it; put user memory back from the backup |
| M5 | **Extras** | `factoryRom` (report, then go; resumable). A journal that sends a unit asserting at boot straight to recovery. Recovery rehearsed in the simulator | Restore the full factory ROM from the page |

**F1 version check (M1)**
- Ping has three states: an answer such as "V2.07 monitor (2,77)", an error reply, or silence.
- On silence, a cable self-test runs: a SysEx echo when THRU is on, with loop and duplicate-reply detection.
- The page then shows the panel fallback: hold SYSTEM SETUP at power-on to see VERSION and SOUNDROM.
- Optional: capture a SEND OUT MIDI dump. It doubles as the user-memory backup, and its `04` header may give the version (untested).

**F4 bank builder (M4)**
- Input: drop WAVs onto 24 pads (12 drums, 12 perc).
- Conversion:
  - a 16-bit WAV passes through unchanged;
  - any other file gets an opt-in WebAudio conversion to 22050 Hz mono 16-bit, labelled "not parity-checked".
- Slots: `fit` picks them by best fit, with a per-sample override.
- The impact view lists every factory sound and kit that changes, plus the ETA.
- **Gate:**
  - the ROM copy has passed `safetyCopy`;
  - a user-memory backup has been captured (SEND OUT MIDI → `.syx`, kept in OPFS and downloadable), or the user explicitly skips it;
  - the user types a confirmation that all user patterns, songs and Drum Sets will be erased.
- Writing:
  1. `install`: sound-ROM sectors, TOC last, journalled in OPFS;
  2. `restore` of the built `restore.syx` holding the new Drum Set;
  3. "power-cycle now" (the sample cache and user memory both need it; there is no remote reload yet).
- "Restore my backup" writes the captured `.syx` back through the same restore path.

## Labels on the page until verified

- **Untested on a unit:**
  - staging at `0x1F4000`;
  - the absolute-offset stub;
  - stereo samples, or rates other than 22050 Hz;
  - Firefox and Android;
  - whether the SEND OUT MIDI `.syx` restores cleanly through the monitor path.
  - the stock check's embedded factory set: one unit's SOUNDROM V1.06d; other sound-ROM versions are untested.
  - **XR20: detected; writes allowed, untested.** Check unit reads the app's product byte (`0x42EBE4`, from the
    firmware); every step works on an XR20, each marked untested; the stock check falls to its own backup (an XR20's
    factory sounds are not SOUNDROM V1.06d); whether the XR20's own update file is Alesis' 1.02 is unconfirmed.
- **Alesis content, your own use only:** the dump and the stock file.

## Facts to verify on the unit, in milestone order

| ID | Fact | Milestone |
|---|---|---|
| V1 | Ping through Chrome WebMIDI on the Mac via the 4i4o (not CH345 cables) | M1 |
| V2 | Replies arrive whole, or the reassembler copes | M1 |
| V3 | The THRU self-test | M1 |
| V4 | OP_HASH matches the received bytes | M2 |
| V5 | About 1.5 KB/s holds over hours in a visible tab | M2 |
| V6 | A V2.07 flash and a revert to 1.02 with browser pacing | M3 |
| V7 | A recovery `.syx` rewrites an intact sector with identical bytes | M3 |
| V8 | RAM staging bench | M4 |
| V9 | The absolute-offset stub | M4 |
| V10 | A browser-written slot plays after a power-cycle | M4 |
| V11 | A SEND OUT MIDI `.syx` restores through `restore` | M4 |
| V12 | A full `factoryRom` from the page | M5 |
| V13 | The stock check on a unit: 252 on-unit hashes match the embedded SOUNDROM V1.06d set (our unit), and how long it takes | M5 |
| V14 | The product byte at `0x42EBE4` reads 0 on our SR-18 (and 1 on an XR20, if one is ever to hand) | M1 |

Each on-unit check is run with a restore image in hand: firmware and ROM writes are never tried without one.

## Verification

1. `npm test` (vitest) passes. The parity vectors regenerated from pinned jtx-remote show no diff in CI, and the jtx-remote tests pass for U1–U10.
2. Every wizard runs end to end against the **Demo unit** simulator in Chrome. Drive it with the claude-in-chrome tools, including resume after a reload mid-dump and mid-install, and the refusal paths (no dump, wrong stock SHA, ping with no reply, a duplicate reply).
3. Byte-equality checks against the CLI:
   - a recovery `.syx`;
   - a V2.07 `.syx` built from a stock 1.02 file;
   - a `restore.syx`;
   - a one-bank dump's SHA-256.
4. The on-unit rows V1–V12, each run as its own session at the unit, in milestone order.

## The web-editor checklist (23 Dec 2026)

The rows every public web editor for a device with our firmware must have, with where this page stands. "Demo"
means done and tried on the Demo unit only; nothing here has been run on a unit through the browser yet.

| ID | Part | State |
|---|---|---|
| W1 | Start screen: one line, then your unit / demo unit / *my unit still has its original firmware* | **gap**: the page opens on step 1 with one line and the Unit menu (real or Demo); the stock-unit way in is only reached after Check unit ("It says V1.0x → go to step 2") |
| W2 | Demo unit | done: five variants (V2.07, stock with and without THRU, XR20, error), offered alone where there is no Web MIDI; plays samples in the Library; its files are refused by a real unit |
| W3 | Getting the firmware on | Demo (step 2); see B |
| W4 | Going back, and recovery | Demo (step 2's stock send after the sound-ROM check, Recovery); reached from Help too |
| W5 | Every feature of the firmware | partial: backup, Library, banks, restore, Remote panel; **gap**: the per-layer MIDI channel set that jtx-remote has |
| W6 | The front panel, live | partial: drawn as the unit's, screen and run flag live, keys, dial and held keys work; **gaps**: only on the Remote panel view (not at the top of every view), the REC and TEMPO lights not read |
| W7 | Your data as files | done: the user memory as `.syx` (capture, restore), the ROM backup as a folder or `.tar` |
| W8 | Help, with credits | done (H) |
| W9 | MIDI log | done (L) |
| W10 | Connection | partial: always in the header, the causes of silence, an unplugged port taken up again by itself; **gap**: a unit that stops answering while connected is not retried by itself (the Remote panel turns Live off and says so) |
| W11 | "Untested" labels | partial: on every untested part, but written where each part is, **not from one table** |
| W12 | Offers only what the unit has | **gap**: V2.07 answers a version and the product byte; no table of what each build has |
| B1 | Is this for me? | partial: models (SR-18, XR20 untested) and the 1.02 file named, how to read the version; **gap**: what is needed and how long, in one place |
| B2 | Risks, plainly | **gap**: no risks section in step 2 |
| B3 | Back up first | partial: SEND OUT MIDI capture (step 1) and the ROM backup (step 3, after V2.07); not asked for before step 2 |
| B4 | Get the image legally | partial: your own 1.02 file, checked by SHA-256 before and after, nothing uploaded; **gap**: Alesis' page no longer lists the download, so there is no link and no Mac/Windows steps to the file |
| B5 | Install | Demo: Download Ready walkthrough, progress, time left, cancel, the unit held; untested on a unit |
| B6 | Check it took | Demo: 60 s of pings, and what the unit shows with SYSTEM SETUP held at power-on |
| B7 | Nothing happens (step 2's own table) | **gap**: Help has the general causes; step 2 has no table of its own |
| B8 | First use | **gap** |
| H1 | Start | done |
| H2 | Controls | done |
| H3 | What V2.07 adds | done |
| H4 | Firmware (and this page's version) | done |
| H5 | Limits | done |
| H6 | Nothing happens? | done (general causes; B7's step-2 table is a gap) |
| H7 | More | done; the manuals are linked through Alesis' current page and an archived copy of its old one |
| H8 | Credits | done: every package in package.json (checked by a test), Preact's licence shipped as `THIRD-PARTY-NOTICES.txt` |
| H9 | Privacy | done |
| L1 | Both ways, time, hex, meaning, "unknown" | done |
| L2 | Polling and bulk folded, a switch for every message | done |
| L3 | Size limit, clear, copy with page version, firmware build and browser | done; no download (Jonno) |
| L4 | Taken at the port, installs included | done for Web MIDI and the Demo unit (no USB HID here) |
| L5 | Blocks by size and progress, no contents; no serial numbers | done: sound-ROM, staging-buffer and unnamed reads and writes by address and length only |

Gaps, in short: W1's third way in, W5's MIDI channel set, W6 on every view and the lights, W10's retry while
connected, W11's one table, W12, B1-B4's text in step 2, B7, B8.
