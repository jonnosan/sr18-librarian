# SR-18 Librarian: screen mockups

The screens as agreed before any code was written (M0, 22 Dec 2026). The page follows them; where it differs, the
page is right and this is the plan.

The page is at sr18.jamtronix.com and runs in Chrome or Edge on a desktop. The numbers come from a dump of one unit's
factory sound ROM:

| ID | Item | Value |
|---|---|---|
| N1 | Samples | 498 |
| N2 | Sounds | 634 |
| N3 | Kits (drum, bass, aux) | 153 |
| N4 | Sound-ROM sectors of 128 KB | 252 |

The example bank in screen 4 is 21 cuts from one song: 1.8 MB of 44.1 kHz mono. Timings are the
CLI's measured rates.

Version 2 of the page (28 Dec 2026) has another frame and other tabs: these are kept as the plan of version 1.

---

## Top bar (every screen)

```
SR-18 Librarian                                   [Demo unit ▾]  ● V2.07 monitor (2,77)
MIDI in: [USB Midi 4i4o Port 1 ▾]   MIDI out: [USB Midi 4i4o Port 1 ▾]   [Check unit]
Steps:  1 Check  ›  2 Firmware  ›  3 Back up ROM  ›  4 Banks      Library · Restore · Recovery
```

---

## 1. Check unit

Case A: the unit answers.
```
✓ The SR-18 answers on 4i4o Port 1.
  Firmware      V2.07 (monitor 2,77)
  ROM backup    none in this browser          → step 3
```

Case B: silence.
```
✗ No answer within 0.5 s (tried 3 times).
  Either the unit runs stock firmware (V1.01 or V1.02, which answer nothing over MIDI), or the cable is wrong.
  Cable test: the page sent 1 SysEx; with MIDI THRU on it came back 1 time ✓ (cable OK, no loop)
  To see the version: switch the SR-18 off, then hold SYSTEM SETUP while switching it on.
    The screen shows VERSION V1.02 (stock) or V2.07, then SOUNDROM.
  [It says V1.0x → go to step 2]   [It says V2.07 → check again]
  Optional: [Capture a user-memory backup] (Setup p17 SEND OUT MIDI; saved here as a .syx)
```

---

## 2. Firmware: V2.07

```
1. Your stock update file.  Alesis' ld32-app-1.02.syx (223 KB zip from Alesis)
   [Choose file]  ✓ ld32-app-1.02.syx  SHA-256 01ab6ea6… = Alesis 1.02 ✓
2. Build V2.07 (in this browser; nothing is uploaded)
   4 edits applied ✓  result SHA-256 34f7b034… = V2.07 ✓        [Download V2.07 .syx]
3. Put the unit in Download Ready: switch it off, hold REC, switch it on.
   The screen says "Download Ready".   [It does → send]
4. Sending  ███████████████░░░░░░  1,118 / 1,707 messages   2 m 31 s left
   Do not touch the unit or the cable.
5. ✓ Sent. Power-cycle the unit, then  [Check unit] (retries for 60 s)
                                    Going back: [Send stock 1.02 instead]
```

---

## 3. Back up the factory sound ROM

```
Back up the factory sound ROM: 32 MB in 32 banks, about 6 h over MIDI (about 11.5 min a bank).
It is kept in this browser and can be downloaded. Every write to the unit needs it.
Keep this tab in front; the screen stays awake. A stop resumes where it left off.

  bank 00 ✓  01 ✓  02 ✓  03 ✓  04 ▓▓▓▓▓░░░ 61%  05 ·  06 · …  31 ·
  1.47 KB/s · 4.6 / 32 MB · 5 h 12 m left · every sector checked against the unit's own hash ✓
  [Pause]
Or: [Import a jtx-remote dump folder]   (bank_00.bin … bank_31.bin + SHA256SUMS)
Done: SHA256SUMS ✓ all 32 banks    [Download as folder]  [Download .tar]
```

---

## 4. Banks: a user Drum Set from your samples

### 4a. Pads

```
User Drum Set: [U00 ▾]   name: [PUTJ    ] (8 chars)
 Drums                                         Perc
 1 clap_bar017_beat2   30 KB 0.35 s            13 Cm_bar041_step01   52 KB 0.60 s
 2 clap_bar018_beat2   30 KB                   14 Cm_bar043_step01   52 KB
 3 clap_bar021_beat2   30 KB                   15 Cm_bar081_step01   52 KB
 4 hat_bar005_step03   10 KB 0.12 s            16 Cm_bar083_step01   52 KB
 5 hat_bar005_step11   10 KB                   17 Eb_bar041_step13   52 KB
 6 hat_bar006_step03   10 KB                   18 Eb_bar043_step13   52 KB
 7 hat_bar006_step11   10 KB                   19 V01_bar009         183 KB 2.12 s
 8 hat_bar007_step03   10 KB                   20 V02_bar010         148 KB 1.72 s
 9 hat_bar007_step11   10 KB                   21 V03_bar011         300 KB 3.48 s
10 (drop a WAV)                                22 V04_bar013         308 KB 3.58 s
11 (drop a WAV)                                23 V05_bar015         303 KB 3.52 s
12 (drop a WAV)                                24 V06_bar017          95 KB 1.10 s
All files are 44.1 kHz mono 16-bit (sent as they are).  [Convert all to 22 kHz: halves the size]
```

### 4b. Plan and impact

Best fit is picked automatically; each slot can be changed.

```
21 samples, 1.84 MB → 21 factory slots in 21 sectors · about 42–63 min to write

 New sample          Slot (factory)   Its size   Used by
 V04_bar013          18b4321e          310 KB    RawMdTom                            [change]
 V05_bar015          b5eb13b9          324 KB    BellRide, RideCym2, FXRide2         [change]
 V03_bar011          a584ce9f          335 KB    RawFTom                             [change]
 V01_bar009          060c83f6          188 KB    20Ride3, Rid1PP                     [change]
 V02_bar010          cf7e3726          151 KB    20RdBel5, 20Ride1, 20Ride4b         [change]
 …  16 more

Changes to the factory set (the old sounds are gone until you restore the ROM):
  40 sounds: EleKick2, EleKick3, ClapSnr, HardSnr, 20Ride1, ElecBas1, PickBas1 … [show all]
  42 kits:   Blues01, Blues04, Bossa, Country1, Dance02, Jazz01 … [show all]
```

### 4c. Before writing

```
⚠ Writing a Drum Set replaces ALL user memory: every user pattern, song and Drum Set on the unit.
  User-memory backup:   ✓ captured 22 Dec 10:52 (SEND OUT MIDI, 81 packets)   [Download .syx]
                        or [Skip: I don't need my user patterns]
  ROM backup:           ✓ complete, SHA256SUMS checked
  Unit:                 ✓ V2.07, stopped.  Unplug any other MIDI source from the SR-18 now.
  Type ERASE to continue: [_____]                                       [Write to the SR-18]
```

### 4d. Writing

```
Sound ROM  ▓▓▓▓▓▓▓▓░░░░░░  9 / 21 sectors   0x0CC0000 verified ✓   about 31 min left
User memory  ·  (after the sound ROM)
Do not play the unit or send it MIDI. A stop can be resumed: run it again.
✓ Done. Power-cycle the SR-18, then choose USER drum set U00 (PUTJ).
  (The new samples only sound after a power-cycle: there is no remote reload yet.)
```

---

## Library · Restore · Recovery

```
Library  [Samples 498] [Sounds 634] [Kits 153]   filter: [kik      ]
 107be6f3  81,140 B  22050 Hz mono  no loop   AmbKik, AmbKik2      ▶  [WAV]
 …
Restore:  [Factory sound ROM] (compares 252 sectors, rewrites the ones that differ)
          [My user-memory backup .syx]
Recovery: the unit says "assert" at boot?  Rebuild one sector from your ROM backup through
          Download Ready: [Pick sector 0x480000 ▾]  [Build]  [Send]
```
