# Installing V2.07 on an SR-18, and going back

These are the steps the page's **Firmware** tab walks through (https://sr18.jamtronix.com/#firmware). The page does
every step a browser can do; this file is the same steps on paper. Try them first on the page's **Demo unit**: it starts
on stock firmware and takes every step, failures included.

**At your own risk.** This page and V2.07 are not from Alesis. Steps marked *untested* have not been tried on a real
unit through the page.

## Is this for me?

| ID | | |
|---|---|---|
| I1 | For | An Alesis SR-18 on firmware **V1.02** (tried on a unit). V1.01: *untested*. To see yours, hold SYSTEM SETUP while you switch the unit on: the screen shows VERSION, then the version |
| I2 | Akai XR20 | The same board, never tried on one (*untested*). The page doesn't stop you; only if you accept that |
| I3 | Not for | The SR-16, an SR-18 on any other version, anything else |
| I4 | You need | A USB MIDI interface that passes SysEx both ways and two MIDI cables (interface OUT → SR-18 MIDI IN, SR-18 MIDI OUT → interface IN); Chrome or Edge on a computer (Firefox: *untested*; Safari, iPhone and iPad have no Web MIDI); Alesis' 1.02 update file (step 1) |
| I5 | Time | About 5 minutes: 3½ minutes of sending, then a restart |
| I6 | What's lost | Nothing: a V2.07 send kept the sound ROM, and your patterns, songs and Drum Sets byte for byte, when it was tried on a unit. Step 0 saves them first all the same |

## What can go wrong, and what undoes it

- The send stops half-way (a cable out, the computer asleep, Cancel): the unit stays in Download Ready, or starts saying
  nothing. Send again: the SR-18's boot loader, which runs Download Ready, is never written by this page, so a send can be
  repeated. Tried on a unit: a send cut a third of the way left a blank screen at power-on, Download Ready still came up
  with REC held, and a whole send then put V2.07 back.
- The boot loader leaves a few bytes blank: rarely it takes a flash erase for failed and skips the rest of that block
  (seen once on our unit). After the send, step 4 checks every byte of V2.07 on the unit (tried on a unit, 25 Dec 2026); if
  any are missing, send the whole of it again, never part.
- The unit starts but the page hears nothing: it is still on stock, or it wasn't restarted. Step 4 tells them apart.
- Writing your own samples (the Drum Sets tab) is a separate step later, with a ROM backup first.

The page asks you to tick that you've read this before either send.

## Putting V2.07 on

0. **Save your patterns, songs and Drum Sets.** On the unit: SYSTEM SETUP → SEND OUT MIDI?, then REC. The page listens and
   keeps the file (download it too). If there is nothing to keep, skip.
1. **Alesis' 1.02 update file.** Alesis no longer offers it. A copy of Alesis' own update zip is kept at the Internet
   Archive: https://archive.org/details/alesis-sr18-firmware-1.02 (`sr18-fw-1.02.zip`, 223 KB). On a Mac, double-click
   the zip; on Windows, right-click → Extract All. Choose `ld32-app-1.02.syx` from inside it. The page checks it by
   SHA-256.
2. **Build V2.07.** The page applies our edits to that file in the browser and checks the result by SHA-256. Nothing is
   uploaded. (You can also download the built `.syx`.)
3. **Download Ready, then send.** Switch the SR-18 off. Hold REC, switch it on, and keep holding REC until the screen
   says Download Ready. The page can't see that screen (the boot loader answers nothing the page knows of), so you
   confirm it, then press send. The screen's counter climbs while the page sends 1,707 messages; after a V2.07 send our
   unit's counter ended at 447k.
4. **Check it took.** Switch the SR-18 off and on with no keys held, then let the page ask it (it tries for 60 s).
   - The page says "the unit runs V2.07", then checks every byte of V2.07 on the unit (its flash hashed 128 KB at a
     time, a few seconds, nothing written; tried on a unit after a send, 25 Dec 2026). "Every byte of V2.07 is on the unit": done. On
     the unit, SYSTEM SETUP held at power-on shows VERSION, then V2.07.
   - "Some of the firmware did not land": send V2.07 again, the whole of it (Download Ready, then send). Never part
     of it. See F6 below.
   - Nothing, and the screen still says Download Ready: it wasn't restarted, or the send didn't finish. Send again.
   - Nothing, and the screen shows a pattern: still stock. Check the version (SYSTEM SETUP at power-on) and send again.
5. **First use.** Open the Panel and press a pad on the page: the SR-18 plays it, and its screen shows on the page. Back
   up the sound ROM (Backup & restore, about 8 h) before any sample work.

## Nothing happens?

| ID | You see | Most likely | Do | Seen on our unit? |
|---|---|---|---|---|
| F1 | The counter ends near 447k, then nothing more | Normal: the send is over | Switch off and on with no keys held, then step 4 | Yes, after a V2.07 send, 24 Dec 2026 |
| F2 | Download Ready, but the counter doesn't move while the page sends | The page's messages don't reach the SR-18's MIDI IN | Check the cable from the interface's OUT to the SR-18's MIDI IN, and the MIDI out port | No |
| F3 | The counter stops part-way | The send was cut (a cable, the computer asleep, the tab closed, Cancel) | Switch off, hold REC and switch on, send again | Yes: cut on purpose at 234K, 25 Dec 2026; the next whole send put it right |
| F4 | `csum!` on the unit's screen | A message reached the unit damaged | Switch off, enter Download Ready again and send again | Once, from a wrongly made test message (19 Dec 2026), not in a firmware send |
| F5 | No "Download Ready" at power-on | REC wasn't held from the moment it was switched on | Switch off, hold REC, switch on, keep holding until the screen says Download Ready | No |
| F6 | Step 4's check after the send finds bytes of V2.07 missing (the screen may have flashed `Failed` for a moment during the send) | The boot loader took a flash erase for failed and skipped the rest of that block, leaving it blank | Switch off, hold REC, switch on, and send the whole of V2.07 again: never part of it (a block at a 128 KB boundary erases the whole stretch) | Once, 25 Dec 2026: block 682, 64 bytes at flash 0x40000; another whole send put it right |

If the unit never answered the page at all, the page's Help ("Nothing happens?") lists the causes, most likely first.

## Going back to stock 1.02

| ID | | |
|---|---|---|
| G1 | You need | Alesis' 1.02 update file (step 1 above), the same cables, and the unit answering as V2.07 for the check |
| G2 | What's lost | The V2.07 monitor, and with it everything on the page that needs it (the Panel, the ROM backup, Sounds, Drum Sets, putting your patterns and songs back). Put V2.07 on again to have them back |
| G3 | What stays | The sound ROM as it is, and your patterns, songs and Drum Sets: a stock 1.02 send kept them byte for byte when it was tried on a unit (25 Dec 2026; only the version in a SEND OUT dump's header changes) |

1. Save your patterns, songs and Drum Sets (as step 0 above).
2. **The sound ROM must be factory first.** Stock 1.02 can't put it back, so the page checks every sector against the
   factory table (or your own ROM backup) and sends stock only when it matches. If you wrote your own samples, put the
   factory sound ROM back first (Backup & restore → Restore).
3. Download Ready, send stock 1.02, switch off and on: the page should then hear nothing, and SYSTEM SETUP at power-on
   shows VERSION, then V1.02.

## Recovery

If the unit says "assert" at boot after a sound-ROM write stopped part-way, the boot loader can rewrite one 128 KB
sector from your ROM backup: Firmware → Recovery. It runs even when the firmware doesn't (hold REC at power-on).

**No ROM backup of your own?** A dump of the factory sound ROM (SOUNDROM V1.06d) is at
https://archive.org/details/alesis-sr18-sound-rom-v1.06d. It is the factory sound ROM, not your own unit's backup. Its
`.tar` can be imported on Backup & restore ("Import a backup .tar"); the page checks all 32 banks on import.
