# Installing V2.07 on an SR-18, and going back

These are the steps the page's **Firmware** tab walks through (https://sr18.jamtronix.com/#firmware). The page does
every step a browser can do; this file is the same steps on paper. Try them first on the page's **Demo unit**: it starts
on its original firmware and takes every step, failures included ("Practise on a pretend one").

**At your own risk.** This page and V2.07 are not from Alesis. Version 1 of the page did all of this on a real unit. Version 2 sends the same messages, no closer
together, but hasn't been on a real unit itself yet. Steps marked *untested* have not been tried on a real
unit through the page.

## Is this for me?

| ID | | |
|---|---|---|
| I1 | For | An Alesis SR-18 on firmware **V1.02** (tried on a unit). V1.01: *untested*. To see yours, hold SYSTEM SETUP while you switch the unit on: the screen shows VERSION, then the version |
| I2 | Akai XR20 | The same board, never tried on one (*untested*). The page doesn't stop you; only if you accept that |
| I3 | Not for | The SR-16, an SR-18 on any other version, anything else |
| I4 | You need | A USB MIDI interface that passes SysEx both ways and two MIDI cables (interface OUT → SR-18 MIDI IN, SR-18 MIDI OUT → interface IN); Chrome or Edge on a computer (Firefox: *untested*; Safari, iPhone and iPad have no Web MIDI); Alesis' 1.02 update file (step 4) |
| I5 | Time | About 5 minutes: 3½ minutes of sending, then a restart |
| I6 | What's lost | Nothing: a V2.07 send kept the sound ROM, and your patterns, songs and Drum Sets byte for byte, when it was tried on a unit. Step 3 saves them first all the same |

## What can go wrong, and what undoes it

- The send stops half-way (a cable out, the computer asleep, Stop): the unit stays in Download Ready, or starts saying
  nothing. Send again: the SR-18's boot loader, which runs Download Ready, is never written by this page, so a send can be
  repeated. Tried on a unit: a send cut a third of the way left a blank screen at power-on, Download Ready still came up
  with REC held, and a whole send then put V2.07 back.
- The boot loader leaves a few bytes blank: rarely it takes a flash erase for failed and skips the rest of that block
  (seen once on our unit). After the send, the last step checks every byte of V2.07 on the unit (tried on a unit, 25 Dec 2026); if
  any are missing, send the whole of it again, never part.
- The unit starts but the page hears nothing: it is still on stock, or it wasn't restarted. The last step tells them apart.
- Writing your own samples (the Drum Sets tab) is a separate step later, with a ROM backup first.

The page asks you to tick that you have read this, for either way.

## Putting V2.07 on

The names are those of the steps on the page.

1. **Is this for me?** Choose "Put our firmware on".
2. **What can go wrong.** Read it, and tick the box.
3. **What is stored in your unit.** Press "Save my patterns, songs and Drum Sets". Then on the unit: SYSTEM SETUP, page 17 (SEND OUT MIDI?), and REC. The
   original firmware sends them too. The page keeps the file; save it on your computer as well. If there is nothing to keep, tick the box.
4. **The maker's file.** Alesis no longer offers its 1.02 update. A copy of Alesis' own zip is kept at the Internet Archive:
   https://archive.org/details/alesis-sr18-firmware-1.02 (`sr18-fw-1.02.zip`, 223 KB). On a Mac, double-click the zip; on Windows, right-click it and
   choose Extract All. Choose `ld32-app-1.02.syx` from it. The page checks it by SHA-256, makes V2.07 from it in your browser, and checks that too.
   Nothing is uploaded.
5. **Update mode.** Choose the MIDI ports if the page asks. Switch the SR-18 off. Hold REC, switch it on, and keep holding REC until its screen says Download
   Ready. The page can't see that screen, and in Download Ready the unit answers nothing. Press the button only when you have read it there.
6. **Install.** The unit's counter climbs while the page sends 1,707 messages, about 3½ minutes. On our unit it ended at 447k.
7. **Did it take?** Switch the SR-18 off and on, with no keys held, and press "Ask my SR-18". The page asks for up to a minute.
   - "Every byte of V2.07 is on the unit": done. On the unit, SYSTEM SETUP held at power-on shows VERSION, and then V2.07.
   - "Some of the firmware did not land": send it again, all of it. See F6 below.
   - Nothing, and the screen still says Download Ready: it wasn't switched off and on, or the sending didn't reach it. Send it again.
   - Nothing, and the screen shows a pattern: still the original firmware. Look at the version, and send it again.

Then open the Panel and press a pad on the page: the SR-18 plays it. Make the ROM backup (Backup & restore, about 8 hours) before you write samples of your
own.

If the page was closed after it had sent everything, the Firmware tab offers "Look at every byte": choose Alesis' file again there, and it compares.

## Nothing happens?

| ID | You see | Most likely | Do | Seen on our unit? |
|---|---|---|---|---|
| F1 | The counter ends near 447k, then nothing more | Normal: the send is over | Switch off and on with no keys held, then the last step | Yes, after a V2.07 send, 24 Dec 2026 |
| F2 | Download Ready, but the counter doesn't move while the page sends | The page's messages don't reach the SR-18's MIDI IN | Check the cable from the interface's OUT to the SR-18's MIDI IN, and the MIDI out port | No |
| F3 | The counter stops part-way | The send was cut (a cable, the computer asleep, the tab closed, Stop) | Switch off, hold REC and switch on, send again | Yes: cut on purpose at 234K, 25 Dec 2026; the next whole send put it right |
| F4 | `csum!` on the unit's screen | A message reached the unit damaged | Switch off, enter Download Ready again and send again | Once, from a wrongly made test message (19 Dec 2026), not in a firmware send |
| F5 | No "Download Ready" at power-on | REC wasn't held from the moment it was switched on | Switch off, hold REC, switch on, keep holding until the screen says Download Ready | No |
| F6 | The last step's check finds bytes of V2.07 missing (the screen may have flashed `Failed` for a moment during the send) | The boot loader took a flash erase for failed and skipped the rest of that block, leaving it blank | Switch off, hold REC, switch on, and send the whole of V2.07 again: never part of it (a block at a 128 KB boundary erases the whole stretch) | Once, 25 Dec 2026: block 682, 64 bytes at flash 0x40000; another whole send put it right |

If the unit never answered the page at all, the page's Help ("Nothing happens?") lists the causes, most likely first.

## Going back to stock 1.02

| ID | | |
|---|---|---|
| G1 | You need | Alesis' 1.02 update file (step 4 above), the same cables, and the unit answering as V2.07 for the check |
| G2 | What's lost | The V2.07 monitor, and with it everything on the page that needs it (the Panel, the ROM backup, Sounds, Drum Sets, putting your patterns and songs back). Put V2.07 on again to have them back |
| G3 | What stays | The sound ROM as it is, and your patterns, songs and Drum Sets: a stock 1.02 send kept them byte for byte when it was tried on a unit (25 Dec 2026; only the version in a SEND OUT dump's header changes) |

The steps are the same, with "Go back to the original firmware" in the first one, and one more:

1. Save your patterns, songs and Drum Sets (step 3 above).
2. **Factory sounds**, before the update mode: the sound ROM must be factory first. Stock 1.02 can't put it back, so the page checks every sector against the
   factory table (or your own ROM backup) and sends stock only when it matches. If you wrote your own samples, put the
   factory sound ROM back first (Backup & restore, Factory sounds).
3. Download Ready, install, switch off and on: the page should then hear nothing, and SYSTEM SETUP at power-on
   shows VERSION, then V1.02.

## Recovery

If the unit says "assert" at boot after a sound-ROM write stopped part-way, the boot loader can rewrite one 128 KB
sector from your ROM backup: Firmware → Recovery, below the steps. It runs even when the firmware doesn't (hold REC at power-on).

**No ROM backup of your own?** A dump of the factory sound ROM (SOUNDROM V1.06d) is at
https://archive.org/details/alesis-sr18-sound-rom-v1.06d. It is the factory sound ROM, not your own unit's backup. Its
`.tar` can be brought in on Backup & restore ("Bring in a backup"); the page checks all 32 banks first.
