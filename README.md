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

## What works now (milestone M1)

| ID | Feature | Status |
|---|---|---|
| W1 | **Check unit.** Ping the V2.07 monitor, up to 3 times. The answer is one of three: answers (with the monitor's version), error reply, or silence | done; tested against the simulator only |
| W2 | **Cable self-test**, run after silence. The page sends one harmless SysEx and counts how often it comes back. With MIDI THRU on, once means the cables are OK; more than once means a loop | **untested** on a unit |
| W3 | **Panel fallback.** How to read the version on the unit itself (hold SYSTEM SETUP at power-on) | done |
| W4 | **User-memory capture.** The page listens while the unit sends SEND OUT MIDI from System Setup page 17. It keeps the dump in the tab and offers it as a `.syx` file | **untested** on a unit through the browser |
| W5 | **Demo unit.** A simulated SR-18 in the page, to try everything without hardware. Four variants: V2.07; stock with THRU on; stock with THRU off; a unit that refuses ping | done |
| W6 | Steps 2 to 4 (firmware, ROM backup, banks) and Library, Restore and Recovery | coming in milestones M2 to M5 ([docs/PLAN.md](docs/PLAN.md)) |

## Your files stay yours

- **No Alesis bytes are shipped.** The firmware step will build V2.07 from *your own* copy of Alesis' 1.02 update
  file. It applies our edits and checks the result by SHA-256.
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
after that check has been done on hardware. Writing to an Akai XR20 will be refused.

## Develop

Needs Node 22 or later. To regenerate the vectors you also need [uv](https://docs.astral.sh/uv/) and a checkout of
jtx-remote.

```sh
npm ci
npm run dev          # http://localhost:5173 (no CSP in dev; the build adds it)
npm test             # vitest: parity vectors, reassembler, monitor, page
npm run typecheck
npm run build        # dist/
npm run vectors      # regenerate vectors/ from ../jtx-remote (or JTX_REMOTE=/path)
```

| ID | Path | What it is |
|---|---|---|
| D1 | `src/core/wire.ts` | The monitor's wire codec (7-bit numbers, nibbles, frames) |
| D2 | `src/core/port.ts` | The Port interface, the Web MIDI port, the reassembler and paced sending |
| D3 | `src/core/monitor.ts` | The SR18 driver: ping, peek, poke, call, bank latch, NOR reads. One request at a time, plus an address allow-list |
| D4 | `src/sim/` | The simulated SR-18 (the Demo unit), ported from jtx-remote's `sr18_sim` |
| D5 | `src/write/` | Our RAM stub's constants and `hash16` |
| D6 | `src/formats/sr18file.ts`, `src/core/capture.ts` | The SEND OUT MIDI dump format and its capture |
| D7 | `vectors/` | Parity vectors made by `gen_vectors.py` from jtx-remote. `manifest.json` pins the commit; CI regenerates them and fails on any difference |

## Credits and licence

By Jonno. Built on [jtx-remote](https://github.com/jonnosan/jtx-remote). MIT licence ([LICENSE](LICENSE)).
Alesis and SR-18 are trademarks of their owners.
