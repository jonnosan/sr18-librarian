# SR-18 firmware V2.07: source

What V2.07 adds to Alesis' firmware 1.02, and how it is built. Alesis' own code isn't here: the build starts from their update file. To put V2.07
on an SR-18 you need none of this: use [the page](https://sr18.jamtronix.com) ([INSTALL.md](../INSTALL.md)).

| ID | File | What it is |
|---|---|---|
| S1 | [`monitor.S`](monitor.S) | all of our code, 512 bytes built (Blackfin assembly). Its head has the messages it answers: ping, read memory, write memory, call |
| S2 | [`build.py`](build.py) | builds the update file from S1 and Alesis'; lists the four places that are changed |

    python3 firmware/build.py ld32-app-1.02.syx OUT.syx

It needs Python 3.10 and GNU binutils for the Blackfin (`bfin-elf`; tried with 2.43.1). It sends nothing to an SR-18. With the source as it stands,
OUT.syx is byte for byte the file the page makes, SHA-256 `34f7b0349015a55680b8173fa92b26cb1d0a11cc14e4abb371537890addddb0a`, and the script says so.
A build of your own that differs has never been on an SR-18: read about recovery in the install guide before you try one.

The page has the finished change as data, in [`src/loader/firmware.ts`](../src/loader/firmware.ts).
How the SR-18 works inside: [technical notes](https://github.com/jonnosan/jtx-undocumented-midi-details/tree/main/sr18).

Licence: MIT, for what is in this folder. The update file you build holds Alesis' work: keep it to yourself.
