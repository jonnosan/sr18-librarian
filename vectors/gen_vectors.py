# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
"""Parity vectors for the TypeScript port, made by running jtx-remote's own Python.

The TypeScript in src/ must produce exactly the bytes jtx-remote does. This script imports `jtxremote` from a
checkout (env JTX_REMOTE, default ../jtx-remote next to this repo), runs the codec, `hash16`, and the real `SR18`
driver against the real wire-level simulator (`jtxremote.devices.sr18_sim`), the boot loader's update and recovery
formats with their pacing (on a SYNTHETIC update file and a synthetic dump: no Alesis bytes, only jtx-remote's own
EDITS and the SHA-256s of the stock bytes they replace), the writer with both RAM stubs, install, factory_rom,
check_factory (and the embedded factory sector hashes: hashes only), restore, the remote panel and the bank builder (on a SYNTHETIC
sound ROM and synthetic WAVs made by rule), and writes what came back as JSON into vectors/. vectors/manifest.json records the jtx-remote commit the vectors came from; CI checks that commit out,
runs this again and fails on any difference.

    uv run vectors/gen_vectors.py                  # or: npm run vectors
    JTX_REMOTE=/path/to/jtx-remote uv run vectors/gen_vectors.py
    JTX_REMOTE_COMMIT=<sha> ...                    # also refuse unless that checkout is at <sha>

The jtx-remote checkout must be clean (no uncommitted changes), so the commit in the manifest is what ran.
Nothing here opens a MIDI port.
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import pathlib
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import wave

HERE = pathlib.Path(__file__).resolve().parent
JTX = pathlib.Path(os.environ.get("JTX_REMOTE") or (HERE.parent.parent / "jtx-remote")).resolve()
GENERATOR = 9                     # bump when the vector format changes


def _git(*args) -> str:
    return subprocess.run(["git", "-C", str(JTX), *args], check=True, capture_output=True, text=True).stdout.strip()


def _checkout() -> str:
    if not (JTX / "jtxremote" / "devices" / "sr18_sim.py").is_file():
        sys.exit(f"gen_vectors: no jtx-remote with sr18_sim at {JTX} (set JTX_REMOTE)")
    sha = _git("rev-parse", "HEAD")
    if _git("status", "--porcelain", "--untracked-files=no"):
        sys.exit(f"gen_vectors: {JTX} has uncommitted changes; the manifest must name what ran. Commit or stash.")
    want = os.environ.get("JTX_REMOTE_COMMIT")
    if want and not sha.startswith(want):
        sys.exit(f"gen_vectors: {JTX} is at {sha}, not {want}")
    return sha


SHA = _checkout()
sys.path.insert(0, str(JTX))

from jtxremote.devices import sr18 as S          # noqa: E402
from jtxremote.devices import sr18_sim as M      # noqa: E402
from jtxremote.devices import sr18_writer as W   # noqa: E402
from jtxremote.devices import sr18_keys as VK    # noqa: E402
from jtxremote.devices import sr18_display as DS  # noqa: E402
from jtxremote.devices import sr18_cli as C      # noqa: E402
from jtxremote.devices import sr18_download as D  # noqa: E402
from jtxremote.devices import sr18_firmware as FW  # noqa: E402
from jtxremote.devices import sr18_soundrom as R  # noqa: E402
from jtxremote.formats import _wav as WAV         # noqa: E402
from jtxremote.formats import sr18file as F      # noqa: E402


def hx(b) -> str:
    return bytes(b).hex()


def pattern(n: int, mul: int, add: int) -> bytes:
    """Deterministic test bytes; src/core tests build the same with the same rule."""
    return bytes((i * mul + add) & 0xFF for i in range(n))


# ---- codec -----------------------------------------------------------------------------------------------------
def codec() -> dict:
    v7_cases = [(0, 1), (0, 5), (1, 2), (127, 2), (128, 2), (0x3FFF, 2), (0x4000, 2), (0x12345, 2), (48, 2),
                (0x20100000, 5), (0x425D00, 5), (0x426000, 5), (0x1F4000, 5), (0xFFE02004, 5), (0xFFFFFFFF, 5),
                (2 ** 35 - 1, 5), (2 ** 35, 5), (-1, 5), (0xFFA09A8C, 5)]
    from_v7_cases = [[], [0], [0x7F], [0x00, 0x01], [0x7F, 0x7F], [0x7F] * 5, [0xFF] * 5, [0x80, 0x81],
                     [0x00, 0x00, 0x00, 0x00, 0x01], [0x00, 0x00, 0x00, 0x08, 0x0F], [0x0C, 0x35, 0x7E, 0x51, 0x0F]]
    nib_cases = [b"", b"\x00", b"\xff", b"\x5a\xa5", pattern(48, 37, 11), bytes(range(256))]
    from_nib_cases = [[], [0x0F], [0x01, 0x02], [0x01, 0x02, 0x03], [0x7F, 0x7F], [0x10, 0x2F],
                      list(S.nibbles(pattern(48, 13, 5)))]
    frame_cases = [(S.PING, []), (S.PEEK, S.v7(0x42EB30, 5) + S.v7(24, 2)), (S.CALL, S.v7(W.FW_CODE, 5)),
                   (S.POKE, S.v7(0x1F4000, 5) + S.v7(2, 2) + S.nibbles(b"\x12\xab")), (S.ERROR, [1])]
    sr = [0xF0, 0x00, 0x00, 0x0E, 0x2D, 0x08]
    parse_cases = [
        [], [0xF0, 0xF7], sr + [0x40, 0xF7], sr + [0x40, 0x01, 0x4D, 0xF7], sr[:-1] + [0x07, 0x40, 0x01, 0xF7],
        sr + [0x40, 0x01, 0x4D], [0x00] + sr[1:] + [0x40, 0xF7], [0xF0, 0x47, 0x6E, 0x08, 0x00, 0xF7],
        [0xF0, 0x47, 0x6E, 0x08, 0x40, 0x01, 0x4D, 0xF7], [0xF0, 0x47, 0x6E, 0x07, 0x40, 0x01, 0x4D, 0xF7],
        [0xF0, 0x00, 0x00, 0x0E, 0x2C, 0x08, 0x40, 0xF7], sr + [0x7F, 0x01, 0xF7], sr + [0x7F, 0xF7],
        [0xF0, 0x7D, 0x01, 0x02, 0x03, 0x04, 0x05, 0xF7], [0xF0, 0x47, 0x6E, 0x08, 0x7F, 0x01, 0xF7],
        [0xF0, 0x47, 0x6E, 0x08, 0xF7], sr + [0xF7],
    ]
    return {
        "v7": [{"value": v, "n": n, "out": S.v7(v, n)} for v, n in v7_cases],
        "from_v7": [{"in": c, "out": S.from_v7(c)} for c in from_v7_cases],
        "nibbles": [{"in": hx(c), "out": S.nibbles(c)} for c in nib_cases],
        "from_nibbles": [{"in": c, "out": hx(S.from_nibbles(c))} for c in from_nib_cases],
        "frame": [{"op": op, "payload": list(pl), "out": S.frame(op, pl)} for op, pl in frame_cases],
        "parse": [{"in": c, "out": (lambda p: None if p is None else [p[0], list(p[1])])(S.parse(c))}
                  for c in parse_cases],
        "frame_xr20": [{"op": op, "payload": list(pl), "out": S.frame(op, pl, "xr20")} for op, pl in frame_cases],
        "header_of": [{"in": c, "out": S.header_of(c)} for c in parse_cases],
    }


def hash16() -> dict:
    cases = [{"in": ""}, {"in": "0100"}, {"in": "ffff"}, {"in": hx(b"\xff" * 256)},
             {"in": hx(pattern(480, 37, 11))},
             {"pattern": {"n": 0x8000, "mul": 37, "add": 11}},
             {"pattern": {"n": 0x20000, "mul": 251, "add": 3}}]
    for c in cases:
        data = bytes.fromhex(c["in"]) if "in" in c else pattern(**c["pattern"])
        c["out"] = W.hash16(data)
    errors = []
    for data in (b"\x01", b"\x01\x02\x03"):
        try:
            W.hash16(data)
            errors.append({"in": hx(data), "error": None})
        except IndexError:
            errors.append({"in": hx(data), "error": "IndexError"})
    return {"cases": cases, "errors": errors}


# ---- the monitor against the simulator --------------------------------------------------------------------------
class VectorSim(M.SimSR18):
    """SimSR18 plus two ways to get an error reply that the plain sim never gives for ping (an ERROR reply to
    a request op, `refuse = {op: payload}`; a ping reply too short to read, `ping_payload`). The TS sim has the same
    two test hooks."""

    def __init__(self, *a, refuse=None, ping_payload=None, **k):
        self.refuse = {int(op): list(pl) for op, pl in (refuse or {}).items()}
        self.ping_payload = ping_payload
        super().__init__(*a, **k)

    def send(self, msg) -> None:
        p = S.parse(bytes(msg))
        if (p is not None and not self.wedged and self.mode == "app" and self.os == "V2.07"
                and (p[0] in self.refuse or (p[0] == S.PING and self.ping_payload is not None))):
            self._log("in", bytes(msg))
            self.clock.advance(len(msg) * 10 / M.BAUD)
            if self.thru:
                self._emit(bytes(msg))
            if p[0] in self.refuse:
                self._reply(S.ERROR, self.refuse[p[0]])
            else:
                self._reply(S.PING | S.REPLY, self.ping_payload)
            return
        super().send(msg)


def run_case(case: dict) -> dict:
    sim_opts = case["sim"]
    kw = dict(os=sim_opts.get("os", "V2.07"), thru=sim_opts.get("thru", False),
              duplicate=sim_opts.get("duplicate", False), strict=sim_opts.get("strict", True), record=True,
              refuse=sim_opts.get("refuse"), ping_payload=sim_opts.get("ping_payload"),
              product=sim_opts.get("product", "sr18"))
    sim = VectorSim(**kw)
    for at, b in sim_opts.get("ram", []):
        sim.ram[at] = b
    for at, spec in sim_opts.get("nor", []):
        sim.nor[at:at + spec["n"]] = pattern(**spec)
    for target, d0 in sim_opts.get("calls", {}).items():
        sim.calls[int(target)] = d0
    d = S.SR18(sim, reply_timeout=sim_opts.get("reply_timeout", 1.0))
    timed = True
    steps = []
    for st in case["steps"]:
        name, args = st[0], st[1:]
        out = {"op": name, "args": args}
        try:
            if name == "ping_state":
                state, value = d.ping_state(*args)
                out["result"] = [state, list(value) if isinstance(value, tuple) else value]
                timed = timed and state != "silent"
            elif name == "version":
                v = d.version(*args)
                out["result"] = None if v is None else list(v)
                timed = timed and v is not None
            elif name == "peek":
                out["result"] = hx(d.peek(*args))
            elif name == "poke":
                addr, spec = args
                out["args"] = [addr, hx(pattern(**spec))]
                out["result"] = d.poke(addr, pattern(**spec))
            elif name == "call":
                out["result"] = d.call(*args)
            elif name == "select_bank":
                out["result"] = d.select_bank(*args)
            elif name == "read_flash":
                out["result"] = hx(d.read_flash(*args))
            elif name == "identify":
                out["result"] = d.identify()
            else:
                raise ValueError(name)
        except S.MonitorRefused as e:
            out["error"], out["refused_op"] = "MonitorRefused", e.op
        except S.SR18Error as e:
            out["error"] = "SR18Error"
        steps.append(out)
    return {
        "name": case["name"], "about": case["about"], "sim": sim_opts, "steps": steps,
        "transcript": [[way, hx(m)] for way, m in sim.transcript],
        "after": {"bank": sim.bank, "violations": len(sim.violations), "wedged": sim.wedged is not None,
                  "clock": round(sim.clock.t, 9) if timed else None},
    }


NOR_EDGE = [[0xFFF00, {"n": 0x200, "mul": 7, "add": 3}]]
CASES = [
    {"name": "ping_ok", "about": "a V2.07 unit answers ping: version and signature",
     "sim": {}, "steps": [["ping_state"], ["version"]]},
    {"name": "ping_silent_stock", "about": "a stock 1.02 unit ignores the monitor command: silence",
     "sim": {"os": "1.02"}, "steps": [["ping_state", 0.05], ["version", 0.05]]},
    {"name": "ping_error", "about": "an ERROR reply naming the ping op",
     "sim": {"refuse": {"0": [0]}}, "steps": [["ping_state"]]},
    {"name": "ping_error_bare", "about": "an ERROR reply naming no op",
     "sim": {"refuse": {"0": []}}, "steps": [["ping_state"]]},
    {"name": "ping_short_reply", "about": "a ping reply too short to read counts as an error",
     "sim": {"ping_payload": [1]}, "steps": [["ping_state"]]},
    {"name": "ping_thru", "about": "MIDI THRU on: our own ping comes back first, then the answer",
     "sim": {"thru": True}, "steps": [["ping_state"], ["ping_state"]]},
    {"name": "ping_stock_thru", "about": "a stock unit with THRU on: only our own message comes back",
     "sim": {"os": "1.02", "thru": True}, "steps": [["ping_state", 0.05]]},
    {"name": "ping_duplicate", "about": "every reply arrives twice: the next request drains the copy",
     "sim": {"duplicate": True}, "steps": [["ping_state"], ["ping_state"], ["peek", W.SCREEN, 24]]},
    {"name": "peek_ram", "about": "peeks of the screen, a channel byte, and 100 bytes in 48-byte chunks",
     "sim": {}, "steps": [["peek", W.SCREEN, 24], ["peek", S.channel_addr("drums"), 1],
                          ["peek", S.channel_addr("bass"), 1], ["peek", W.FILESYS_PTR, 4], ["peek", 0x1F4000, 100]]},
    {"name": "poke_then_peek", "about": "a 100-byte poke in three chunks, read back",
     "sim": {}, "steps": [["poke", 0x1F4000, {"n": 100, "mul": 37, "add": 11}], ["peek", 0x1F4000, 100]]},
    {"name": "call", "about": "call returns d0, unsigned, all 32 bits",
     "sim": {"calls": {str(0x00012345): 0xFEDCBA98, str(0x00012346): 0x7F}},
     "steps": [["call", 0x00012345], ["call", 0x00012346], ["call", S.SAVE_SETUP], ["call", 0x00012347]]},
    {"name": "select_bank", "about": "the NOR bank latch",
     "sim": {}, "steps": [["select_bank", 5], ["select_bank", 31], ["select_bank", 32]]},
    {"name": "read_flash_bank_boundary", "about": "read_flash across the bank 0 / bank 1 boundary, bank 0 restored",
     "sim": {"nor": NOR_EDGE}, "steps": [["read_flash", 0xFFFC0, 0x80], ["peek", S.FLASH_WINDOW + 0xFFFC0, 8]]},
    {"name": "read_flash_upper_bank", "about": "read_flash inside bank 1 only",
     "sim": {"nor": NOR_EDGE}, "steps": [["read_flash", 0x100000, 0x40]]},
    {"name": "core_mmr_refused", "about": "the host refuses core-MMR peeks and pokes before sending",
     "sim": {}, "steps": [["peek", 0xFFE02004, 4], ["peek", 0xFFDFFFFE, 4], ["ping_state"]]},
    {"name": "peek_refused", "about": "an ERROR reply to a peek",
     "sim": {"refuse": {"1": [1]}}, "steps": [["peek", W.SCREEN, 4]]},
    {"name": "identify_sr18", "about": "the app's product byte reads 0: an Alesis SR-18, SR-18 reply header",
     "sim": {}, "steps": [["ping_state"], ["identify"]]},
    {"name": "identify_xr20", "about": "the product byte reads 1: an Akai XR20, XR20 reply header (writes allowed)",
     "sim": {"product": "xr20"}, "steps": [["ping_state"], ["identify"], ["peek", S.channel_addr("drums"), 1],
                                          ["poke", S.channel_addr("drums"), {"n": 1, "mul": 0, "add": 3}],
                                          ["call", S.SAVE_SETUP]]},
    {"name": "identify_xr20_sr18_header", "about": "byte 1 with the SR-18 reply header (an XR20 on V2.07 as built): "
     "expected, no warning", "sim": {"ram": [[S.PRODUCT_BYTE, 1]]}, "steps": [["identify"]]},
    {"name": "identify_sr18_xr20_header", "about": "byte 0 with the XR20 reply header: a warning, no refusal",
     "sim": {"product": "xr20", "ram": [[S.PRODUCT_BYTE, 0]]}, "steps": [["identify"]]},
    {"name": "identify_unknown", "about": "a product byte that is neither 0 nor 1: unknown (byte N), no warning",
     "sim": {"ram": [[S.PRODUCT_BYTE, 0x42]]}, "steps": [["identify"]]},
    {"name": "identify_refused", "about": "an ERROR reply to the product peek",
     "sim": {"refuse": {"1": [1]}, "product": "xr20"}, "steps": [["identify"]]},
    {"name": "resync_after_silence", "about": "after a ping timed out, a peek first pings again; unanswered, the "
     "peek is not sent", "sim": {"os": "1.02", "reply_timeout": 0.05},
     "steps": [["ping_state", 0.05], ["peek", W.SCREEN, 4], ["call", 0x00012345]]},
    {"name": "resync_after_wedge", "about": "a call that wedges the unit times out; the next call pings first and "
     "stops there (the call is never sent again)", "sim": {"strict": False, "reply_timeout": 0.05},
     "steps": [["call", W.FW_CODE], ["call", 0x00012345], ["ping_state", 0.05]]},
]


# ---- the simulator alone (raw messages in, messages out) ---------------------------------------------------------
def sim_raw() -> list:
    sr = [0xF0, 0x00, 0x00, 0x0E, 0x2D, 0x08]
    poke = lambda a, data: S.frame(S.POKE, [*S.v7(a, 5), *S.v7(len(data), 2), *S.nibbles(data)])
    peek = lambda a, n: S.frame(S.PEEK, [*S.v7(a, 5), *S.v7(n, 2)])
    call = lambda a: S.frame(S.CALL, S.v7(a, 5))
    cases = [
        ("framing", {}, [S.frame(S.PING), [0xF0, 0x47, 0x6E, 0x08, 0x00, 0xF7], [0xF0, 0x47, 0x6E, 0x08, 0x00, 0x00,
                         0x00, 0xF7], sr + [0x05, 0xF7], sr + [0x01, 0x00, 0xF7], [0xF0, 0x7D, 0x01, 0xF7],
                         [0x90, 0x3C, 0x00], S.frame(S.PING)]),
        ("note_relatches", {}, [poke(S.FLASH_BANK_LATCH, b"\x00\x03"), [0x90, 0x24, 0x64],
                                peek(S.FLASH_WINDOW, 4), [0x99, 0x24, 0x00]]),
        ("stub_before_load", {"strict": False}, [call(W.FW_CODE), S.frame(S.PING)]),
        ("wedge_poke", {"strict": False}, [poke(0x200220, b"\x00"), S.frame(S.PING)]),
        ("app_data_poke", {"strict": False}, [poke(0x425D3C, bytes(4)), poke(0x426000, bytes(16)),
                                              poke(0x625D3C, bytes(4)), poke(W.APP_DATA[1], bytes(4)),
                                              poke(W.APP_DATA[0] - 4, bytes(4)), peek(0x426000, 16),
                                              S.frame(S.PING)]),
        ("core_mmr_peek", {"strict": False}, [peek(0xFFE02004, 4), S.frame(S.PING)]),
        ("poke_count", {"strict": False}, [poke(0x1F4000 + 48 * i, bytes([i]) * 48) for i in range(8)]
                                          + [call(0x12345), poke(0x1F4000, b"\x01")]),
        ("poke_stub_and_latch_do_not_count", {"strict": False},
         [poke(W.FW_CODE + 48 * i, W.FLASHWRITE[48 * i:48 * i + 48]) for i in range(14)]
         + [poke(S.FLASH_BANK_LATCH, bytes([0, b])) for b in range(8)] + [peek(W.FW_CODE, 16)]),
        ("dropped_pokes", {}, [poke(0x20000010, b"\xaa"), peek(0x20000010, 1), poke(0xFFC00000, b"\x01"),
                               poke(0x00700000, b"\x5a\xa5"), peek(0x006FFFFF, 4)]),
        ("stock_silent", {"os": "1.02"}, [S.frame(S.PING), peek(W.SCREEN, 4)]),
        ("thru_duplicate", {"thru": True, "duplicate": True}, [S.frame(S.PING), [0xF0, 0x7D, 0x01, 0xF7]]),
        ("save_setup", {}, [poke(S.channel_addr("drums"), b"\x03"), call(S.SAVE_SETUP),
                            peek(S.channel_addr("drums"), 1)]),
        ("xr20", {"product": "xr20"}, [S.frame(S.PING), [0xF0, 0x47, 0x6E, 0x08, 0x00, 0xF7], peek(S.PRODUCT_BYTE, 1),
                                       sr + [0x05, 0xF7]]),
    ]
    out = []
    for name, opts, msgs in cases:
        sim = VectorSim(os=opts.get("os", "V2.07"), strict=opts.get("strict", True), thru=opts.get("thru", False),
                        duplicate=opts.get("duplicate", False), record=True, product=opts.get("product", "sr18"))
        steps = []
        for m in msgs:
            sim.send(bytes(m))
            got = []
            while (r := sim.recv(0)) is not None:
                got.append(hx(r))
            steps.append({"in": hx(m), "out": got, "bank": sim.bank, "wedged": sim.wedged is not None,
                          "violations": len(sim.violations), "pokes_since_call": sim.pokes_since_call})
        out.append({"name": name, "sim": opts, "steps": steps, "clock": round(sim.clock.t, 9)})
    return out


# ---- the user-memory dump format (SEND OUT MIDI) ----------------------------------------------------------------
def sr18file() -> dict:
    blocks = [pattern(64, 37, 11), b"\xff" * 64, pattern(64, 251, 200)]
    msgs = F.restore_messages(blocks)
    blob = b"".join(msgs)
    k1 = [b"", b"\x80", pattern(7, 37, 200), pattern(70, 13, 129), pattern(10, 255, 255)]
    return {
        "restore_messages": {"blocks": [hx(b) for b in blocks], "out": [hx(m) for m in msgs]},
        "commands": [F.command(m) for m in msgs],
        "dump_blocks": [hx(b) for b in F.dump_blocks(msgs)],
        "end_count": F.end_count(msgs[-1]),
        "pack_k1": [{"in": hx(d), "out": hx(F.pack_k1(d))} for d in k1],
        "unpack_k1": [{"in": hx(F.pack_k1(d)), "out": hx(F.unpack_k1(F.pack_k1(d)))} for d in k1],
        "split_messages": {"in": hx(b"\x12\x34" + blob[:40] + blob), "out": [hx(m) for m in
                                                                          F.split_messages(b"\x12\x34" + blob[:40] + blob)]},
        "packet_ok": [{"in": hx(F.unpack_k1(F.payload(m))), "out": F.packet_ok(F.unpack_k1(F.payload(m)))}
                      for m in msgs[1:-1]] + [{"in": hx(pattern(70, 1, 0)), "out": F.packet_ok(pattern(70, 1, 0))}],
    }


# ---- the RAM stub: load, ops, hashes (M2) ----------------------------------------------------------------------
def _since(sim, at: int) -> list:
    return [[way, hx(m)] for way, m in sim.transcript[at:]]


def stub() -> dict:
    """The stub's own frames: load_writer, ensure_writer (loads once, then only peeks), op, nor_hash, ram_hash."""
    sim = VectorSim(record=True)
    sim.nor[0x80000:0xA0000] = pattern(0x20000, 37, 11)
    sim.nor[0x1FE0000:0x1FE8000] = pattern(0x8000, 251, 3)
    d = S.SR18(sim)
    steps = []

    def step(name, args, fn):
        at = len(sim.transcript)
        result = fn()
        steps.append({"op": name, "args": args, "result": result, "frames": _since(sim, at), "bank": sim.bank})

    step("ensure_writer", [], lambda: W.ensure_writer(d))
    step("ensure_writer", [], lambda: W.ensure_writer(d))
    step("op", [W.OP_NOP, 0, 0, 0], lambda: W.op(d, W.OP_NOP))
    step("nor_hash", [0x80000, W.SECTOR], lambda: W.nor_hash(d, 0x80000))
    step("nor_hash", [0x1FE0000, 0x8000], lambda: W.nor_hash(d, 0x1FE0000, 0x8000))
    step("poke", [W.BUF, hx(pattern(0x60, 13, 7))], lambda: d.poke(W.BUF, pattern(0x60, 13, 7)))
    step("ram_hash", [W.BUF, 0x60], lambda: W.ram_hash(d, W.BUF, 0x60))
    step("ram_hash", [W.BUF, 0x61], lambda: W.ram_hash(d, W.BUF, 0x61))
    step("op", [W.OP_HASH, 0, W.BUF, 0x20], lambda: W.op(d, W.OP_HASH, 0, W.BUF, 0x20, timeout=5.0))
    step("op", [W.OP_COPY, 0x20, W.BUF, 0x40], lambda: W.op(d, W.OP_COPY, 0x20, W.BUF, 0x40))
    step("peek", [W.BUF, 0x40], lambda: hx(d.peek(W.BUF, 0x40)))
    step("power_cycle", [], lambda: sim.power_cycle())
    step("ensure_writer", [], lambda: W.ensure_writer(d))        # after a power-cycle: loaded again
    step("load_writer", [], lambda: W.load_writer(d))
    return {"flashwrite": hx(W.FLASHWRITE), "steps": steps,
            "hashes": {"nor_80000": W.hash16(pattern(0x20000, 37, 11)), "nor_1fe0000": W.hash16(pattern(0x8000, 251, 3))},
            "violations": len(sim.violations)}


# ---- dump_rom against the simulator, with its per-sector check on the unit (M2) ---------------------------------
def ramp(n: int) -> bytes:
    """The NOR contents jtx-remote's dump tests use."""
    return bytes((i * 7 + (i >> 12)) & 0xFF for i in range(n))


def _kinds(transcript) -> list:
    """The host's frames by kind (latch, NOR peek, stub peek, stub load, params, call), runs collapsed."""
    out = []
    for way, m in transcript:
        if way != "in":
            continue
        op, pl = S.parse(m)
        a = S.from_v7(pl[0:5]) if op in (S.PEEK, S.POKE) else None
        if op == S.PEEK:
            k = "peek-stub" if W.FW_CODE <= a < W.FW_CODE + len(W.FLASHWRITE) else "peek-nor"
        elif op == S.POKE:
            k = {S.FLASH_BANK_LATCH: "latch", W.FW_PARAMS: "params"}.get(
                a, "load" if W.FW_CODE <= a < W.FW_CODE + len(W.FLASHWRITE) else f"poke {a:#x}")
        elif op == S.CALL:
            k = "call"
        else:
            k = f"op {op}"
        if out and out[-1][0] == k:
            out[-1][1] += 1
        else:
            out.append([k, 1])
    return out


def digest(transcript) -> str:
    h = hashlib.sha256()
    for way, m in transcript:
        h.update(f"{way} {bytes(m).hex()}\n".encode())
    return h.hexdigest()


def _make_file(spec, nor) -> bytes:
    if "ramp" in spec:
        lo, hi = spec["ramp"]
        data = bytearray(nor[lo:hi])
    else:
        data = bytearray(pattern(**spec["pattern"]))
    for off, x in spec.get("flip", []):
        data[off] ^= x
    return bytes(data)


def _files(d: pathlib.Path) -> dict:
    out = {}
    for f in sorted(d.iterdir()):
        b = f.read_bytes()
        out[f.name] = {"size": len(b), "sha256": hashlib.sha256(b).hexdigest()}
        if f.name == "SHA256SUMS":
            out[f.name]["text"] = b.decode()
    return out


DUMP_CASES = [
    {"name": "clean_two_sectors", "about": "one 256 KB bank (two sectors): pieces, the stub loaded once, a hash each",
     "bank_bytes": 0x40000, "nor": 0x200000, "runs": [{"banks": [1]}]},
    {"name": "garble_once", "about": "one byte of the second sector garbled on the line: that sector read again",
     "bank_bytes": 0x40000, "nor": 0x200000, "runs": [{"banks": [1], "garbles": [0x100000 + 0x20000 + 0x1234]}]},
    {"name": "give_up_then_resume", "about": "three garbled reads: DumpError, the .part cut back; run again: done",
     "bank_bytes": 0x40000, "nor": 0x200000,
     "runs": [{"banks": [0], "garbles": [0x20005] * 3}, {"banks": [0]}]},
    {"name": "resume_part_after_power_cycle",
     "about": "a .part with a bad first sector and part of the second, the stub lost to a power-cycle",
     "bank_bytes": 0x40000, "nor": 0x200000,
     "runs": [{"banks": [0], "load_writer": True, "power_cycle": True,
               "files": {"bank_00.part": {"ramp": [0, 0x24000], "flip": [[0x100, 0xFF]]}}}]},
    {"name": "resume_mid_piece", "about": "a .part that ends inside a piece: the rest read from there, short last piece",
     "bank_bytes": 0x40000, "nor": 0x200000,
     "runs": [{"banks": [0], "files": {"bank_00.part": {"ramp": [0, 0x2100A]}}}]},
    {"name": "sums_when_all_banks_in", "about": "bank 05 already whole (skipped); bank 31 completes the set: SHA256SUMS",
     "bank_bytes": 0x40000, "nor": 0x2000000,
     "runs": [{"banks": [5, 31], "files": dict(
         [(f"bank_{b:02d}.bin", {"pattern": {"n": 16, "mul": b + 1, "add": 1}}) for b in range(31) if b != 5]
         + [("bank_05.bin", {"ramp": [0x500000, 0x540000]})])}]},
    {"name": "full_bank", "about": "a whole 1 MB bank (eight sectors), one byte of sector 5 garbled once",
     "bank_bytes": None, "nor": 0x300000,
     "runs": [{"banks": [2], "garbles": [0x200000 + 5 * W.SECTOR + 77]}]},
]


def dump() -> list:
    out = []
    for case in DUMP_CASES:
        nor = ramp(case["nor"])
        sim = VectorSim(nor=nor, record=True)
        d = S.SR18(sim)
        tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
        old_bank = W.BANK
        runs = []
        try:
            if case["bank_bytes"]:
                W.BANK = case["bank_bytes"]
            for run in case["runs"]:
                if run.get("load_writer"):
                    W.load_writer(d)
                if run.get("power_cycle"):
                    sim.power_cycle()
                for name, spec in run.get("files", {}).items():
                    (tmp / name).write_bytes(_make_file(spec, nor))
                for g in run.get("garbles", []):
                    sim.garble(g)
                at = len(sim.transcript)
                logs, error = [], None
                try:
                    W.dump_rom(d, tmp, banks=run["banks"], log=logs.append)
                except W.DumpError as e:
                    error = str(e)
                tr = sim.transcript[at:]
                runs.append({**run, "error": error, "digest": digest(tr), "frames": len(tr), "kinds": _kinds(tr),
                             "head": [[w, hx(m)] for w, m in tr[:40]],
                             "logs": [x for x in logs if "KB/s" not in x], "files_after": _files(tmp), "bank": sim.bank,
                             "violations": len(sim.violations), "garbles_left": len(sim.garbles)})
        finally:
            W.BANK = old_bank
            shutil.rmtree(tmp)
        out.append({"name": case["name"], "about": case["about"], "bank_bytes": case["bank_bytes"],
                    "nor": case["nor"], "runs": runs})
    return out


# ---- the sound ROM: a synthetic one, built like jtx-remote's tests/test_sr18.py _build_rom (M2) -----------------
TABLES = {"samples": 0x81000, "sounds": 0x82000, "patterns": 0x83000, "songs": 0x83200, "aux": 0x83300,
          "bass": 0x83400, "drum": 0x84000}


def build_rom(spec) -> bytes:
    """A sound ROM from a spec: the TOC fields, the sample / sound / program tables (records, then bodies right after
    them), the samples' headers and PCM. src/rom/buildrom.ts builds the same bytes from the same spec."""
    img = bytearray(b"\xff" * spec["size"])

    def put(off, data):
        img[off:off + len(data)] = data

    def field(addr, base):
        put(addr, struct.pack("<I", (base - addr) & 0xFFFFFFFF))

    def name8(s):
        return s.encode("latin1")[:8].ljust(8, b"\0")

    def table(fld, base, entries):
        field(fld, base)
        put(base, struct.pack("<I", len(entries)))
        for i, (nm, at, ln) in enumerate(entries):
            put(base + 4 + i * R.REC, struct.pack("<II", (at - (base + 4) - i * R.REC) & 0xFFFFFFFF, ln) + name8(nm))

    t = spec["tables"]
    ents = []
    for s in spec["samples"]:
        pcm = pattern(**s["pcm"])
        loop = 0xFFFFFFFF if s["loop"] is None else s["loop"]
        put(s["at"], struct.pack("<IHBBI", s["frames"], s["rate"], s["channels"], 2, loop) + pcm)
        ents.append((s["id"], s["at"], s.get("length", R.HDR + len(pcm))))
    table(R.SAMPLES, t["samples"], ents)
    n, ents = len(spec["sounds"]), []
    for i, snd in enumerate(spec["sounds"]):
        at = t["sounds"] + 4 + n * R.REC + i * W.DESC
        km = bytearray(W.DESC)
        for z, sid in enumerate(snd["zones"]):
            km[z * 18:z * 18 + 8] = name8(sid)
        if snd.get("pitched"):
            km[290] = 1                                   # the fixed-pitch byte: not fixed
        put(at, km)
        ents.append((snd["name"], at, W.DESC))
    table(R.MULTISAMPLES, t["sounds"], ents)
    for kind in ("aux", "bass", "drum"):
        progs = spec["programs"][kind]
        n, ents = len(progs), []
        for i, p in enumerate(progs):
            at = t[kind] + 4 + n * R.REC + i * 0x1F8
            body = bytearray(0x1F8)
            body[21] = p["npads"]
            for k, nm in enumerate(p["pads"][:24]):
                body[24 + k * 20:24 + k * 20 + 8] = name8(nm)
            put(at, body)
            ents.append((p["name"], at, 0x1F8))
        table(R.PROGRAMS[kind], t[kind], ents)
    for key, fld in (("patterns", R.PATTERNS), ("songs", R.SONGS)):
        field(fld, t[key])
        put(t[key], struct.pack("<I", spec[key]))
    return bytes(img)


ROM_SPECS = [
    {"name": "test_sr18", "about": "the same bytes as jtx-remote tests/test_sr18.py _build_rom",
     "size": 0xA0000, "tables": TABLES, "patterns": 2, "songs": 1,
     "samples": [{"id": "aaaa0001", "at": 0x90000, "frames": 4, "rate": 22050, "channels": 1, "loop": None,
                  "pcm": {"n": 8, "mul": 1, "add": 0}},
                 {"id": "bbbb0002", "at": 0x90100, "frames": 3, "rate": 44100, "channels": 2, "loop": 1,
                  "pcm": {"n": 12, "mul": 1, "add": 0}}],
     "sounds": [{"name": "TestKik", "zones": ["aaaa0001", "bbbb0002"]}],
     "programs": {"aux": [], "bass": [], "drum": [{"name": "Kit1", "npads": 1, "pads": ["TestKik"]}]}},
    {"name": "bank_span", "about": "over two banks (bank 1 only a .part): a sample across the bank edge, stereo, "
                                   "loops, an unused sample, an empty one, unknown and repeated zones, 30 pads",
     "size": 0x110000, "tables": TABLES, "patterns": 7, "songs": 3, "part_from": 0x100000,
     "samples": [{"id": "kik00001", "at": 0x90000, "frames": 40, "rate": 22050, "channels": 1, "loop": None,
                  "pcm": {"n": 80, "mul": 37, "add": 11}},
                 {"id": "snr00002", "at": 0x90100, "frames": 30, "rate": 44100, "channels": 1, "loop": 10,
                  "pcm": {"n": 60, "mul": 13, "add": 5}},
                 {"id": "hat00003", "at": 0xA0000, "frames": 4000, "rate": 32000, "channels": 2, "loop": None,
                  "pcm": {"n": 16000, "mul": 251, "add": 3}},
                 {"id": "span0004", "at": 0xFFF80, "frames": 100, "rate": 22050, "channels": 1, "loop": 0,
                  "pcm": {"n": 200, "mul": 7, "add": 1}},
                 {"id": "unus0005", "at": 0x100200, "frames": 8, "rate": 48000, "channels": 1, "loop": None,
                  "pcm": {"n": 16, "mul": 3, "add": 9}},
                 {"id": "odd00006", "at": 0x100300, "frames": 0, "rate": 22050, "channels": 1, "loop": None,
                  "pcm": {"n": 0, "mul": 1, "add": 0}, "length": 28}],
     "sounds": [{"name": "Kick", "zones": ["kik00001"]},
                {"name": "Snare", "zones": ["snr00002", "kik00001", "snr00002"]},
                {"name": "Hat", "zones": ["hat00003", "zzzz9999", "", "span0004"]},
                {"name": "SpanLong", "zones": ["span0004"]},
                {"name": "Silent", "zones": []},
                {"name": "Odd", "zones": ["odd00006"]}],
     "programs": {"aux": [{"name": "Aux1", "npads": 2, "pads": ["Hat", "Kick"]}],
                  "bass": [{"name": "ElecBas1", "npads": 1, "pads": ["SpanLong"]}],
                  "drum": [{"name": "Kit1", "npads": 30, "pads": ["Kick", "Snare", "Kick", "", "Hat"]},
                           {"name": "Kit2", "npads": 2, "pads": ["Snare", "Hat", "Kick"]},
                           {"name": "Empty", "npads": 0, "pads": []}]}},
]


class _Dev:
    def __init__(self, read):
        self.read = read

    def sound_rom(self):
        return R.SoundRom(self.read)


def _sample(s) -> dict:
    return {"index": s.index, "id": s.id, "flash": s.flash, "length": s.length, "nsamples": s.nsamples,
            "rate": s.rate, "channels": s.channels, "loop": s.loop,
            "sectors": [s.sectors.start, s.sectors.stop]}


CATALOGUE_FLAGS = [[], ["--samples"], ["--samples", "--detail"], ["--samples", "--usage"],
                   ["--samples", "--detail", "--usage"], ["--sounds"], ["--sounds", "--usage"], ["--kits"]]


def soundrom() -> list:
    out = []
    for spec in ROM_SPECS:
        img = build_rom(spec)
        tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
        try:
            cut = spec.get("part_from", len(img))
            (tmp / "bank_00.bin").write_bytes(img[:cut] + b"\xff" * (R.BANK_BYTES - cut) if cut < R.BANK_BYTES
                                              else img[:R.BANK_BYTES])
            if cut >= R.BANK_BYTES:
                (tmp / "bank_01.part").write_bytes(img[R.BANK_BYTES:])
            rom = R.SoundRom(R.DumpReader(tmp).read)
            wavs, pcms = {}, {}
            for s in rom.samples():
                s, pcm = rom.sample_pcm(s)
                pcms[s.id] = {"sample": _sample(s), "pcm": hx(pcm)}
                C._save_wav(tmp / "x.wav", s, pcm)
                wavs[s.id] = hx((tmp / "x.wav").read_bytes())
            catalogue = []
            for flags in CATALOGUE_FLAGS:
                lines = []
                C.catalogue(_Dev(rom._read), flags, lines.append)
                catalogue.append({"flags": flags, "lines": lines})
            out.append({
                "name": spec["name"], "about": spec["about"], "spec": spec,
                "image_sha256": hashlib.sha256(img).hexdigest(), "image_len": len(img),
                "counts": rom.counts(),
                "samples": [_sample(s) for s in rom.samples()],
                "samples_detail": [_sample(s) for s in rom.samples(detail=True)],
                "sounds": [{"index": s.index, "name": s.name, "sample_ids": s.sample_ids} for s in rom.sounds()],
                "sounds_bare": [{"index": s.index, "name": s.name, "sample_ids": s.sample_ids}
                                for s in rom.sounds(with_samples=False)],
                "kits": [[k, v] for k, v in rom.kits().items()],
                "users": [[k, v] for k, v in C.rom_sample_users(rom).items()],
                "sample_pcm": pcms, "wav": wavs, "catalogue": catalogue,
            })
        finally:
            shutil.rmtree(tmp)
    return out


# ---- WAV bytes (formats/_wav.py) -------------------------------------------------------------------------------
def wav() -> dict:
    smpl_cases = [(22050, 60, 0, None), (22050, 60, 0, (10, 99)), (44100, 48, 0x80000000, (0, 0)), (32000, 60, 0, None),
                  (48000, 72, 5, (7, 8)), (1, 60, 0, None), (3, 60, 0, None), (7, 0, 0, (1, 2)),
                  (400000000, 60, 0, None), (80000000, 60, 0, None)]
    wav_cases = [
        {"data": hx(pattern(8, 1, 0)), "rate": 22050, "channels": 1, "bits": 16},
        {"data": hx(pattern(12, 1, 0)), "rate": 44100, "channels": 2, "bits": 16, "smpl": [44100, 60, 0, [1, 2]]},
        {"data": hx(pattern(7, 3, 1)), "rate": 8000, "channels": 1, "bits": 8, "pad": True},
        {"data": hx(pattern(7, 3, 1)), "rate": 8000, "channels": 1, "bits": 8, "pad": False},
        {"data": "", "rate": 22050, "channels": 1, "bits": 16, "smpl": [22050, 60, 0, None]},
        {"data": hx(pattern(300, 37, 11)), "rate": 32000, "channels": 2, "bits": 16, "smpl": [32000, 60, 0, [0, 74]]},
    ]
    for c in wav_cases:
        sm = c.get("smpl")
        smpl = WAV.smpl_chunk(sm[0], root=sm[1], fraction=sm[2], loop=None if sm[3] is None else tuple(sm[3])) \
            if sm else None
        c["out"] = hx(WAV.wav_bytes(bytes.fromhex(c["data"]), c["rate"], c["channels"], c["bits"],
                                    pad=c.get("pad", False), smpl=smpl))
    return {"smpl": [{"rate": r, "root": k, "fraction": f, "loop": None if lp is None else list(lp),
                      "out": hx(WAV.smpl_chunk(r, k, f, lp))} for r, k, f, lp in smpl_cases],
            "wav": wav_cases}


# ---- a dump folder: DumpReader, verify_sha256sums, the safety copy ----------------------------------------------
READER_FILES = {"bank_00.bin": {"pattern": {"n": 0x100000, "mul": 37, "add": 11}},
                "bank_01.part": {"pattern": {"n": 0x300, "mul": 13, "add": 5}},
                "bank_02.bin": {"pattern": {"n": 0x40, "mul": 1, "add": 0}},
                "bank_02.part": {"pattern": {"n": 0x80, "mul": 3, "add": 0}},
                "bank_03.bin.part": {"pattern": {"n": 0x100, "mul": 5, "add": 7}}}
READS = [(0, 16), (0xFFFF0, 0x20), (0xFFFF0, 0x310), (0x100000, 0x300), (0x1002F0, 0x20), (0x200000, 0x40),
         (0x200030, 0x20), (0x300000, 0x100), (0x3000F0, 0x10), (0x400000, 1), (0x200040, 1), (0x5FFFFF, 0)]


def _write_files(d: pathlib.Path, files: dict) -> None:
    for name, spec in files.items():
        (d / name).write_bytes(bytes.fromhex(spec["hex"]) if "hex" in spec else pattern(**spec["pattern"]))


def dumpstore() -> dict:
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
    try:
        d = tmp / "reader"
        d.mkdir()
        _write_files(d, READER_FILES)
        reader = R.DumpReader(d)
        reads = []
        for off, n in READS:
            try:
                got = reader.read(off, n)
                reads.append({"off": off, "n": n, "sha256": hashlib.sha256(got).hexdigest(), "len": len(got),
                              "head": hx(got[:8])})
            except EOFError as e:
                reads.append({"off": off, "n": n, "error": "EOFError", "message": str(e)})
        empty = tmp / "empty"
        empty.mkdir()
        try:
            R.DumpReader(empty)
            no_banks = None
        except FileNotFoundError:
            no_banks = "FileNotFoundError"

        banks = {f"bank_{b:02d}.bin": pattern(16, b + 1, 3) for b in range(32)}
        line = lambda name: f"{hashlib.sha256(banks[name]).hexdigest()}  {name}\n"
        all_sums = "# made by the vectors\n\n" + "".join(line(n) for n in sorted(banks))
        cases = [
            ("no_arg", None, None),
            ("missing_dir", "absent", None),
            ("empty_dir", {}, None),
            ("partial_only", {"bank_00.part": banks["bank_00.bin"]}, None),
            ("no_sums_some_banks", {n: banks[n] for n in list(sorted(banks))[:3]}, None),
            ("good", dict(banks), all_sums),
            ("bad_hash", {**banks, "bank_07.bin": b"\x00" + banks["bank_07.bin"][1:]}, all_sums),
            ("listed_missing", {n: banks[n] for n in sorted(banks) if n != "bank_31.bin"}, all_sums),
            ("sums_cover_31", dict(banks), "".join(line(n) for n in sorted(banks)[:31])),
            ("single_space", dict(banks), all_sums.replace("  bank_00.bin", " bank_00.bin")),
            ("star_name", dict(banks), all_sums.replace("  bank_00.bin", "  *bank_00.bin")),
            ("sums_only", {}, all_sums),
        ]
        sums = []
        for name, files, text in cases:
            entry = {"name": name}
            if files is None:
                where = None
            elif files == "absent":
                where = tmp / name
                entry["absent"] = True
            else:
                where = tmp / name
                where.mkdir()
                for fn, b in files.items():
                    (where / fn).write_bytes(b)
                if text is not None:
                    (where / "SHA256SUMS").write_text(text)
                entry["files"] = {fn: hx(b) for fn, b in files.items()}
                entry["sums"] = text
            if where is not None and files != "absent":
                entry["verify"] = list(D.verify_sha256sums(where))
            for key, verb in (("safety", "install"), ("safety_recovery", "build-recovery")):
                said = []
                try:
                    C._safety_copy(None if where is None else str(where), verb, said.append)
                    entry[key] = {"exit": None, "out": said}
                except SystemExit as e:
                    entry[key] = {"exit": str(e).replace(str(tmp), "DIR"), "out": said}
            sums.append(entry)
        return {"reader": {"files": READER_FILES, "reads": reads, "no_banks": no_banks}, "sums": sums}
    finally:
        shutil.rmtree(tmp)


# ---- the boot loader's update format: V2.07 edits on a SYNTHETIC update file (M3) --------------------------------
# No Alesis bytes: the "stock" app image is made from a rule, with "V1.02" at the version string's offset. It is the
# size of Alesis' app 1.02 (1,707 messages: 1,706 of 192 image bytes and one of 80), and the page offers this same
# file as the Demo unit's stock update (src/loader/firmware.ts `demoStockImage`).
SYN = {"n": 1706 * 192 + 80, "mul": 29, "add": 7, "base": 0x20000, "version_at": 0x42AF4, "version": "V1.02"}


def syn_image(spec=SYN) -> bytes:
    img = bytearray(pattern(spec["n"], spec["mul"], spec["add"]))
    at = spec["version_at"]
    img[at:at + len(spec["version"])] = spec["version"].encode()
    return bytes(img)


def update_file(image: bytes, base: int) -> bytes:
    """An update file for `image` loaded at `base`: 192-byte blocks (a shorter last one), each raw block image +
    address + 5 zero + 0x05 + XOR, packed by jtx-remote's own `encode_message`."""
    out = bytearray()
    for k in range(0, len(image), D.BLOCK):
        raw = bytearray(image[k:k + D.BLOCK]) + struct.pack("<I", base + k) + bytes(5) + b"\x05\x00"
        raw[-1] = FW.block_xor(raw)
        out += FW.encode_message(bytes(raw), 1 + len(D.HEADER) + -(-len(raw) * 8 // 7) + 1)
    return bytes(out)


def _err(fn):
    try:
        fn()
        return None
    except ValueError as e:
        return str(e)


def sha(b) -> str:
    return hashlib.sha256(bytes(b)).hexdigest()


SMALL = {"n": 192 * 2 + 80, "mul": 37, "add": 11, "base": 0x20000}


def firmware() -> dict:
    stock = update_file(syn_image(), SYN["base"])
    msgs = D.split_messages(stock)
    unchecked = [(w, at, None, new) for (w, at, _, new) in FW.EDITS]
    out = FW.apply_edits(stock, unchecked)
    omsgs = D.split_messages(out)
    changed = [k for k, (a, b) in enumerate(zip(msgs, omsgs)) if a != b]
    raws = [FW.decode_message(m) for m in msgs]
    spans = FW.image_spans(raws)

    small_img = pattern(SMALL["n"], SMALL["mul"], SMALL["add"])
    small = update_file(small_img, SMALL["base"])
    old = small_img[190:194]
    small_cases = [
        ("across_blocks", [["two blocks", 190, sha(old), "a1b2c3d4"]]),
        ("unchecked", [["two blocks", 190, None, "a1b2c3d4"]]),
        ("last_block", [["tail", 192 * 2 + 70, sha(small_img[454:464]), "00" * 10]]),
        ("two_edits", [["a", 0, None, "ff"], ["b", 400, sha(small_img[400:403]), "010203"]]),
        ("same_bytes", [["no change", 10, sha(small_img[10:12]), small_img[10:12].hex()]]),
        ("wrong_old", [["wrong", 100, sha(b"\x00\x00"), "1234"]]),
        ("past_end", [["too far", 192 * 2 + 78, None, "112233"]]),
        ("empty_edit", [["nothing", 5, sha(b""), ""]]),
    ]
    apply_cases = []
    for name, edits in small_cases:
        c = {"name": name, "edits": edits}
        try:
            r = FW.apply_edits(small, [tuple(e) for e in edits])
            c["out"] = hx(r)
        except ValueError as e:
            c["error"] = str(e)
        apply_cases.append(c)

    picks = sorted({0, 1, len(msgs) - 2, len(msgs) - 1, *changed})
    return {
        "constants": {"STOCK_SHA256": FW.STOCK_SHA256, "V207_SHA256": FW.V207_SHA256, "TRAILER": FW.TRAILER,
                      "HEADER": list(D.HEADER), "BLOCK": D.BLOCK,
                      "EDITS": [[w, at, old_sha, new] for (w, at, old_sha, new) in FW.EDITS]},
        "synthetic": {
            "spec": SYN, "image_sha256": sha(syn_image()), "stock_sha256": sha(stock), "stock_len": len(stock),
            "messages": len(msgs), "lengths": sorted({len(m) for m in msgs}),
            "spans": {"count": len(spans), "first": list(spans[0]), "last": list(spans[-1])},
            "changed": changed,
            "picks": [{"k": k, "stock": hx(msgs[k]), "raw": hx(raws[k]), "out": hx(omsgs[k]),
                       "xor": FW.block_xor(raws[k])} for k in picks],
            "out_sha256": sha(out), "out_len": len(out),
            "identify_stock": FW.identify(stock), "identify_out": FW.identify(out),
            "build_v207_error": _err(lambda: FW.build_v207(stock)),
            "checked_error": _err(lambda: FW.apply_edits(stock, FW.EDITS)),
        },
        "small": {"spec": SMALL, "syx": hx(small), "cases": apply_cases,
                  "spans": [list(s) for s in FW.image_spans([FW.decode_message(m) for m in D.split_messages(small)])]},
        "decode": [{"msg": hx(m), "raw": hx(FW.decode_message(m))}
                   for m in [msgs[0], msgs[-1], b"\xf0" + D.HEADER + bytes([0x7F, 0x7F, 0x01]) + b"\xf7",
                             b"\xf0" + D.HEADER + b"\xf7"]],
        "encode": [{"raw": hx(raws[0]), "length": len(msgs[0]), "out": hx(FW.encode_message(raws[0], len(msgs[0])))},
                   {"raw": hx(raws[-1]), "length": len(msgs[-1]),
                    "out": hx(FW.encode_message(raws[-1], len(msgs[-1])))},
                   {"raw": "0102030405", "length": 13, "out": hx(FW.encode_message(bytes.fromhex("0102030405"), 13))},
                   {"raw": "0102030405", "length": 14,
                    "error": _err(lambda: FW.encode_message(bytes.fromhex("0102030405"), 14))}],
        "block_xor": [{"in": h, "out": FW.block_xor(bytes.fromhex(h))}
                      for h in ["", "05", "0102", "ff00ff", hx(pattern(203, 37, 11))]],
        "identify": [{"sha256": FW.STOCK_SHA256, "out": "stock 1.02"}, {"sha256": FW.V207_SHA256, "out": "V2.07"}],
    }


# ---- recovery downloads and pacing (M3) --------------------------------------------------------------------------
def ramp_at(off: int, n: int) -> bytes:
    """The NOR the recovery vectors read: ramp() at an absolute offset."""
    return bytes(((off + i) * 7 + ((off + i) >> 12)) & 0xFF for i in range(n))


def runs(xs) -> list:
    out = []
    for x in xs:
        if out and out[-1][0] == x:
            out[-1][1] += 1
        else:
            out.append([x, 1])
    return out


RECOVERY_AT = 0x480000


def _recovery(base=RECOVERY_AT) -> bytes:
    return D.build_sector_download(ramp_at, base)


def download() -> dict:
    syx = _recovery()
    msgs = D.split_messages(syx)
    tiles = D._tile()
    reader_short = lambda off, n: ramp_at(off, n - 1)
    builds = [{"base": b, "error": _err(lambda b=b: D.build_sector_download(ramp_at, b))}
              for b in (0x480001, 0x60000, 0x0, 0x7FFFF)]
    builds.append({"base": 0x80000, "short_reader": True,
                   "error": _err(lambda: D.build_sector_download(reader_short, 0x80000))})
    last = D.build_sector_download(ramp_at, 0x1FE0000)

    bad_xor = bytearray(msgs[5])
    bad_xor[40] ^= 0x01
    app = b"".join(D._encode_block(0x60000 + o, ramp_at(0x60000 + o, D.BLOCK)) for o in tiles)
    stray = msgs[:-1] + [D._encode_block(RECOVERY_AT + W.SECTOR, ramp_at(RECOVERY_AT + W.SECTOR, D.BLOCK))]
    bad_header = bytearray(msgs[3])
    bad_header[5] = 0x04
    bad_trailer_raw = bytearray(FW.decode_message(msgs[2]))
    bad_trailer_raw[D.BLOCK + 9] = 0x06
    bad_trailer_raw[-1] = FW.block_xor(bad_trailer_raw)
    bad_trailer = FW.encode_message(bytes(bad_trailer_raw), len(msgs[2]))
    upd = update_file(syn_image(), SYN["base"])
    checks = {
        "ok": syx, "tail_missing": b"".join(msgs[:-1]), "no_first_block": b"".join(msgs[1:]),
        "next_sector": b"".join(stray), "bad_checksum": b"".join(msgs[:5] + [bytes(bad_xor)] + msgs[6:]),
        "app_sector": app, "firmware_file": upd, "empty": b"",
        "bad_header": b"".join(msgs[:3] + [bytes(bad_header)] + msgs[4:]),
        "bad_trailer": b"".join(msgs[:2] + [bad_trailer] + msgs[3:]),
        "duplicated": syx + msgs[7],
        "reordered": b"".join([msgs[0], msgs[2], msgs[1]] + msgs[3:]),
        "base_again": b"".join(msgs[:300] + [msgs[0]] + msgs[300:]),
    }
    check_cases = []
    for name, b in checks.items():
        c = {"name": name}
        try:
            c["base"] = D.check_sector_download(b)
        except ValueError as e:
            c["error"] = str(e)
        if name in ("ok", "firmware_file", "empty"):
            c["sha256"] = sha(b)
        else:
            c["syx"] = hx(b) if len(b) < 4000 else None
        check_cases.append(c)

    split_cases = []
    for name, b in [("three", b"\xf0\x01\xf7\xf0\xf7\xf0\x02\x03\xf7"), ("empty", b""),
                    ("junk_first", b"\x00\xf0\x01\xf7"), ("junk_between", b"\xf0\x01\xf7\x05\xf0\xf7"),
                    ("no_end", b"\xf0\x01\x02")]:
        c = {"name": name, "in": hx(b)}
        try:
            c["out"] = [hx(m) for m in D.split_messages(b)]
        except ValueError as e:
            c["error"] = str(e) if "expected" in str(e) else "ValueError"
        split_cases.append(c)

    upd_msgs = D.split_messages(upd)
    up_gaps = FW.update_gaps(upd_msgs)
    near = D._encode_block(0x40000 - 0xC0 + 0x10, bytes(D.BLOCK))     # its 32-byte pages miss 0x40000
    reach = D._encode_block(0x40000 - 0xA0, bytes(D.BLOCK))           # its page 5 is at 0x40000
    exact = D._encode_block(0x480000, bytes(D.BLOCK))
    rec_gaps = D.gaps(msgs, D.ERASE_WAIT)
    return {
        "constants": {"BLOCK": D.BLOCK, "TRAILER": D.TRAILER, "SOUND_ROM_AT": D.SOUND_ROM_AT,
                      "LINE_MARGIN": D.LINE_MARGIN, "MSG_GAP": D.MSG_GAP, "ERASE_WAIT": D.ERASE_WAIT,
                      "SECTOR": W.SECTOR},
        "recovery": {"base": RECOVERY_AT, "sha256": sha(syx), "len": len(syx), "messages": len(msgs),
                     "tiles": {"count": len(tiles), "first": tiles[:3], "last": tiles[-3:]},
                     "picks": [{"k": k, "msg": hx(msgs[k]), "decoded": [D.decode_block_data(msgs[k])[0],
                                                                        hx(D.decode_block_data(msgs[k])[1])]}
                               for k in (0, 1, len(msgs) - 2, len(msgs) - 1)],
                     "sector_sha256": sha(ramp_at(RECOVERY_AT, W.SECTOR)),
                     "last_sector": {"base": 0x1FE0000, "sha256": sha(last)}},
        "builds": builds,
        "checks": check_cases,
        "split": split_cases,
        "sector_base_of": [{"in": a, "out": D.sector_base_of(a)} for a in (0, 0x1FFFF, 0x20000, 0x48ABCD, 0x1FFFFFF)],
        "message_gap": [{"len": n, "out": D.message_gap(n)} for n in (239, 111, 0, 1, 10, 1000)],
        "gaps": {"update": {"runs": runs(up_gaps), "total": math.fsum(up_gaps), "lengths": runs(len(m) for m in upd_msgs)},
                 "recovery": {"runs": runs(rec_gaps), "total": math.fsum(rec_gaps)},
                 "erase_none_first": D.gaps(msgs[:2])},
        "sector_starts": {"update": FW.sector_start_messages(upd_msgs),
                          "layout_picks": [[k, list(FW.block_layout(upd_msgs)[k])] for k in (0, 1, 682, 1365, 1706)],
                          "cases": [{"msg": hx(m), "starts": FW.sector_start_messages([m])} for m in (near, reach, exact)],
                          "recovery": FW.sector_start_messages(msgs)},
        "update_image": {"sha256": sha(FW.update_image(upd)), "len": len(FW.update_image(upd)),
                         "refused": [_err(lambda: FW.update_image(upd_msgs[0] + upd_msgs[2])),
                                     _err(lambda: FW.update_image(exact))]},
    }


# ---- the simulator's boot loader (Download Ready) (M3) -----------------------------------------------------------
class _SleepOn:
    """time.sleep -> the sim's clock while streaming (jtx-remote's sim tests do the same with monkeypatch)."""

    def __init__(self, clock):
        self.clock = clock

    def __enter__(self):
        self.real = time.sleep
        time.sleep = self.clock.sleep

    def __exit__(self, *a):
        time.sleep = self.real


def _state(sim) -> dict:
    return {"mode": sim.mode, "os": sim.os, "download_state": sim.download_state,
            "download_bytes": sim.download_bytes, "violations": len(sim.violations)}


def loader_sim() -> dict:
    stock = update_file(syn_image(), SYN["base"])
    ours = FW.apply_edits(stock, [(w, at, None, new) for (w, at, _, new) in FW.EDITS])
    app_len = SYN["n"]

    # 1. a stock unit (nothing in its NOR: "auto" reads no V2.07) flashed with the stock file, then with V2.07
    sim = VectorSim(os="auto", record=True)
    d = S.SR18(sim, reply_timeout=0.2)
    steps = []

    def step(name, fn):
        at = len(sim.transcript)
        result = fn()
        tr = sim.transcript[at:]
        steps.append({"op": name, "result": result, "state": _state(sim), "frames": len(tr), "digest": digest(tr),
                      "app_sha256": sha(sim.nor[M.APP_AT:M.APP_AT + app_len]),
                      "version": bytes(sim.nor[M.VERSION_AT:M.VERSION_AT + 5]).hex()})

    def flash(syx):
        progress, slept = [], []
        with _SleepOn(sim.clock):
            on_clock = time.sleep
            time.sleep = lambda s: (slept.append(s), on_clock(s))[1]
            n = FW.stream_update(sim, syx, progress=lambda k, t: progress.append([k, t]))
        # the waits after each message (the sim's clock also counts each message's own line time: not here)
        return {"sent": n, "progress": progress, "slept": math.fsum(slept),
                "erase_waits": [k for k, w in enumerate(slept) if w == D.ERASE_WAIT]}

    def verify(syx):
        return [list(b) for b in W.verify_app(d, FW.update_image(syx), stub=W.V2)]

    def hole():
        # the hole seen on a unit on 25 Dec 2026: a misjudged erase at 0x40000 skipped the rest of block 682
        sim.nor[0x40000:0x40040] = b"\xff" * 0x40
        return None

    def ping():
        s, v = d.ping_state(0.05)
        return [s, list(v) if isinstance(v, tuple) else v]

    step("ping", ping)
    step("power_cycle_rec", lambda: sim.power_cycle(hold="REC"))
    step("ping_in_loader", ping)
    step("flash_stock", lambda: flash(stock))
    step("power_cycle", lambda: sim.power_cycle())
    step("ping", ping)
    step("power_cycle_rec", lambda: sim.power_cycle(hold="REC"))
    step("flash_v207", lambda: flash(ours))
    step("power_cycle", lambda: sim.power_cycle())
    step("ping", ping)
    step("verify_v207", lambda: verify(ours))
    step("hole", hole)
    step("verify_v207", lambda: verify(ours))
    step("power_cycle_rec", lambda: sim.power_cycle(hold="REC"))
    step("flash_stock", lambda: flash(stock))
    step("power_cycle", lambda: sim.power_cycle())
    step("ping", ping)
    update = {"stock_sha256": sha(stock), "v207_sha256": sha(ours), "steps": steps}

    # 2. a recovery: sector 0x480000 erased (a write that stopped), rewritten from the dump; its neighbours untouched
    syx = _recovery()
    sim = VectorSim(record=True)
    sim.nor[RECOVERY_AT - W.SECTOR:RECOVERY_AT + 2 * W.SECTOR] = ramp_at(RECOVERY_AT - W.SECTOR, 3 * W.SECTOR)
    sim.nor[RECOVERY_AT:RECOVERY_AT + W.SECTOR] = b"\xff" * W.SECTOR
    sim.nor[RECOVERY_AT + 0x100:RECOVERY_AT + 0x200] = bytes(0x100)          # half-programmed bytes, too
    sim.power_cycle(hold="REC")
    progress = []
    t0 = sim.clock.t
    with _SleepOn(sim.clock):
        sent = D.stream_download(sim, syx, progress=lambda k, t: progress.append([k, t]))
    recovery = {"sent": sent, "progress": progress, "state": _state(sim), "digest": digest(sim.transcript),
                "frames": len(sim.transcript), "seconds": round(sim.clock.t - t0, 9),
                "sector_sha256": sha(sim.nor[RECOVERY_AT:RECOVERY_AT + W.SECTOR]),
                "around_sha256": sha(sim.nor[RECOVERY_AT - W.SECTOR:RECOVERY_AT + 2 * W.SECTOR]),
                "want_around_sha256": sha(ramp_at(RECOVERY_AT - W.SECTOR, 3 * W.SECTOR))}
    sim.power_cycle()
    recovery["after_power_cycle"] = _state(sim)

    # 3. bad messages: the loader hangs (csum / overflow) and takes nothing more until a power cycle
    msgs = D.split_messages(syx)
    bad = bytearray(msgs[1])
    bad[20] ^= 0x01
    def raw_msg(data: bytes) -> bytes:
        raw = bytearray(data) + struct.pack("<I", 0x4A0000) + bytes(5) + b"\x05\x00"
        raw[-1] = FW.block_xor(raw)
        return FW.encode_message(bytes(raw), 1 + len(D.HEADER) + -(-len(raw) * 8 // 7) + 1)

    big_msg = raw_msg(ramp_at(0x4A0000, 199))          # 199 + 11 = 210 bytes = 240 groups: whole, but too big
    short_msg = raw_msg(ramp_at(0x4A0000, 11))         # 11 + 11 = 22 bytes: a zero-padded last group
    exact_msg = raw_msg(ramp_at(0x4A0000, 10))         # 10 + 11 = 21 bytes = 24 groups: a short block, taken
    low = D._encode_block(0x0, bytes(D.BLOCK))
    hang_cases = [
        ("bad_checksum", [msgs[0], bytes(bad), msgs[2]]),
        ("overflow", [msgs[0], big_msg, msgs[1]]),
        ("zero_padded_short", [short_msg, msgs[0]]),
        ("short_exact", [exact_msg, msgs[0]]),
        ("other_sysex_ignored", [bytes([0xF0, 0x00, 0x00, 0x0E, 0x2D, 0x08, 0x00, 0xF7]), bytes([0x90, 0x24, 0x64]),
                                 msgs[0]]),
        ("boot_loader_address", [low]),
    ]
    hangs = []
    for name, seq in hang_cases:
        sim = VectorSim(record=True)
        sim.power_cycle(hold="REC")
        st = []
        for m in seq:
            sim.send(m)
            st.append({"in": hx(m) if len(m) < 64 else sha(m), "state": _state(sim)})
        sim.power_cycle()
        hangs.append({"name": name, "steps": st, "msgs": [hx(m) for m in seq], "after": _state(sim),
                      "nor_sha256": sim.nor_sha256()})
    return {"update": update, "recovery": recovery, "hangs": hangs}


# ---- M4: the writer (both stubs), install, restore, the bank builder ---------------------------------------------
# Everything here runs on a SYNTHETIC sound ROM (`BANK_ROM`, built by `build_rom`) and synthetic WAVs made by rule
# (`riff`): no Alesis bytes. The jtx-remote functions run against the wire-level simulator, with two test hooks the
# TS sim has too (`WriteSim`).
from jtxremote.devices import sr18_bank as K     # noqa: E402
from jtxremote.songkit import build as B         # noqa: E402
from jtxremote.songkit import slots as SL        # noqa: E402

BANK_ROM = {
    "name": "bank", "about": "the bank builder's ROM: 9 samples over three sound sectors (one across a sector edge), "
                             "10 sounds (two pitched), three drum kits and a bass program",
    "size": 0x100000, "tables": TABLES, "patterns": 0, "songs": 0,
    "samples": [
        {"id": "a0000001", "at": 0xA0000, "frames": 300, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 600, "mul": 3, "add": 0}},
        {"id": "a0000002", "at": 0xA1000, "frames": 1000, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 2000, "mul": 5, "add": 1}},
        {"id": "a0000003", "at": 0xA2000, "frames": 2500, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 5000, "mul": 7, "add": 2}},
        {"id": "a0000004", "at": 0xA4000, "frames": 150, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 300, "mul": 11, "add": 3}},
        {"id": "b0000009", "at": 0xBF000, "frames": 4000, "rate": 22050, "channels": 1, "loop": 100,
         "pcm": {"n": 8000, "mul": 13, "add": 4}},
        {"id": "c0000005", "at": 0xC4000, "frames": 4500, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 9000, "mul": 17, "add": 5}},
        {"id": "c0000006", "at": 0xC8000, "frames": 600, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 1200, "mul": 19, "add": 6}},
        {"id": "e0000007", "at": 0xE0000, "frames": 2000, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 4000, "mul": 23, "add": 7}},
        {"id": "e0000008", "at": 0xE2000, "frames": 50, "rate": 22050, "channels": 1, "loop": None,
         "pcm": {"n": 100, "mul": 29, "add": 8}}],
    "sounds": [{"name": "Kik1", "zones": ["a0000001"]}, {"name": "Snr1", "zones": ["a0000002", "a0000003"]},
               {"name": "Hat1", "zones": ["a0000004"]}, {"name": "Tom1", "zones": ["c0000005"]},
               {"name": "Pitch1", "zones": ["c0000006"], "pitched": True}, {"name": "Perc1", "zones": ["e0000007"]},
               {"name": "Bass1", "zones": ["e0000008"], "pitched": True}, {"name": "Spare1", "zones": ["e0000007"]},
               {"name": "Ride1", "zones": ["b0000009"]}, {"name": "Crash1", "zones": ["b0000009", "a0000004"]}],
    "programs": {"aux": [], "bass": [{"name": "BassA", "npads": 1, "pads": ["Bass1"]}],
                 "drum": [{"name": "KitA", "npads": 3, "pads": ["Kik1", "Snr1", "Hat1"]},
                          {"name": "KitB", "npads": 5, "pads": ["Tom1", "Perc1", "Pitch1", "Kik1", "Ride1"]},
                          {"name": "KitC", "npads": 2, "pads": ["Crash1", "Ride1"]}]},
}
BANK_NOR_END = 0x100000            # install / factory_rom scan the sound ROM up to here (the ROM's size)


def riff(rate=22050, channels=1, bits=16, data=b"", tag=1, before=(), between=(), after=(), data_size=None,
         block_align=None) -> bytes:
    """A WAV by hand: RIFF, optional chunks before fmt / between fmt and data / after data (each (id, bytes), padded
    to even), fmt (16 bytes), data (`data_size` may claim more than is there)."""
    def chunk(cid, body, size=None):
        return cid + struct.pack("<I", len(body) if size is None else size) + body + (b"\0" if len(body) % 2 else b"")
    width = (bits + 7) // 8 * channels if block_align is None else block_align
    fmt = struct.pack("<HHIIHH", tag, channels, rate, rate * width, width, bits)
    body = b"WAVE" + b"".join(chunk(c, b) for c, b in before) + chunk(b"fmt ", fmt)
    body += b"".join(chunk(c, b) for c, b in between) + chunk(b"data", data, data_size)
    body += b"".join(chunk(c, b) for c, b in after)
    return b"RIFF" + struct.pack("<I", len(body)) + body


def pcm(frames, channels=1, seed=0) -> bytes:
    return bytes((i * 7 + frames + seed) & 0xFF for i in range(2 * channels * frames))


WAV_SETS = {
    "A": {"a_clap.wav": {"frames": 900}, "b_hat.wav": {"frames": 100},
          "c_vox.wav": {"frames": 4000, "rate": 44100}},
    "stereo": {"st.wav": {"frames": 900, "channels": 2}},
    "tiny": {f"{i}.wav": {"frames": 50, "seed": i} for i in range(4)},
    "C": {"k.wav": {"frames": 400, "seed": 9}, "s.wav": {"frames": 700, "seed": 3}},
    "names": {"B.wav": {"frames": 20}, "a.wav": {"frames": 30}, "c.WAV": {"frames": 40}, "notes.txt": {"raw": "6869"}},
    "big": {"huge.wav": {"frames": 20000}},
    "many": {f"w{i:02d}.wav": {"frames": 10 + i} for i in range(25)},
    "pads_tsv": {"x.wav": {"frames": 60}, "y.wav": {"frames": 80, "seed": 1},
                 "pads.tsv": {"text": "pad\tfile\n13\ty.wav\n24\tx.wav\n"}},
}


def wav_file(spec) -> bytes:
    if "raw" in spec:
        return bytes.fromhex(spec["raw"])
    if "text" in spec:
        return spec["text"].encode()
    ch = spec.get("channels", 1)
    return riff(spec.get("rate", 22050), ch, 16, pcm(spec["frames"], ch, spec.get("seed", 0)))


def _write_set(d: pathlib.Path, name: str) -> dict:
    d.mkdir(parents=True, exist_ok=True)
    out = {}
    for fn, spec in WAV_SETS[name].items():
        b = wav_file(spec)
        (d / fn).write_bytes(b)
        out[fn] = hx(b)
    return out


BANK_CASES = [
    {"name": "three", "set": "A", "kw": {"kit": 5, "name": "mykit"}},
    {"name": "keep_least_used", "set": "tiny", "kw": {"keep_sounds": ["Snr1"]}},
    {"name": "override_span", "set": "A", "kw": {"kit": 7, "name": "PUTJ", "override": {"3": "b0000009"}}},
    {"name": "minimal", "set": "A", "kw": {"kit": 99, "name": "x", "pattern": False}},
    {"name": "second_song", "set": "C", "kw": {"kit": 1, "name": "SONG2"}},
    {"name": "names_sorted", "set": "names", "kw": {}},
    {"name": "pads_tsv", "set": "pads_tsv", "kw": {"kit": 42, "name": "perc"}},
    {"name": "override_too_small", "set": "A", "kw": {"override": {"3": "a0000004"}}},
    {"name": "override_not_free", "set": "A", "kw": {"override": {"1": "a0000001"}}},
    {"name": "override_taken_twice", "set": "A", "kw": {"override": {"1": "e0000007", "2": "e0000007"}}},
    {"name": "override_no_wav", "set": "A", "kw": {"override": {"9": "e0000007"}}},
    {"name": "override_unknown", "set": "A", "kw": {"override": {"1": "zzzz0000"}}},
    {"name": "too_big", "set": "big", "kw": {}},
    {"name": "too_many", "set": "many", "kw": {}},
    {"name": "kit_100", "set": "A", "kw": {"kit": 100}},
    {"name": "name_empty", "set": "A", "kw": {"name": ""}},
    {"name": "name_not_ascii", "set": "A", "kw": {"name": "été"}},
    {"name": "keep_unknown", "set": "A", "kw": {"keep_sounds": ["Nope"]}},
    {"name": "no_pads", "set": None, "kw": {}},
    {"name": "pad_25", "set": None, "pads": {"25": "A/b_hat.wav"}, "kw": {}},
    {"name": "stereo_refused", "set": "stereo", "kw": {}},
]


def _dump_dir(d: pathlib.Path, img: bytes) -> pathlib.Path:
    d.mkdir(parents=True, exist_ok=True)
    (d / "bank_00.bin").write_bytes(img)
    return d


def _bank(case, tmp: pathlib.Path, dump_dir: pathlib.Path) -> dict:
    """One bank case, run from inside `tmp` so every path in the outputs is relative ("A/b_hat.wav", "out")."""
    out = {"name": case["name"], "set": case["set"], "kw": case["kw"]}
    kw = dict(case["kw"])
    if "override" in kw:
        kw["override"] = {int(k): v for k, v in kw["override"].items()}
    old = os.getcwd()
    os.chdir(tmp)
    try:
        if case.get("pads") is not None:
            pads = {int(k): pathlib.Path(v) for k, v in case["pads"].items()}
        elif case["set"] is None:
            pads = {}
        else:
            try:
                pads = K.pads_from_dir(pathlib.Path(case["set"]))
            except K.BankError as e:
                out["error"] = str(e)
                return out
        out["pads"] = {str(k): str(v) for k, v in pads.items()}
        try:
            plan = K.plan_bank(str(dump_dir), pads, **kw)
        except K.BankError as e:
            out["error"] = str(e)
            return out
        dest = pathlib.Path("out_" + case["name"])
        lines = K.write_bank(plan, dest)
        out["lines"] = lines
        out["files"] = {}
        for f in sorted(dest.iterdir()):
            b = f.read_bytes()
            if f.suffix in (".tsv", ".json", ".txt"):
                out["files"][f.name] = b.decode()
            else:
                out["files"][f.name] = {"sha256": sha(b), "len": len(b)}
        syx = (dest / "restore.syx").read_bytes()
        out["restore_syx"] = hx(syx)
        _, sectors, edits = W.plan_install(str(dump_dir), dest, dest / "keymaps_nor.tsv")
        out["install"] = {"sectors": [[s, W.hash16(img), sha(img)] for s, img in sectors],
                          "edits": [[fl, len(b), sha(b), lab] for fl, b, lab in edits]}
        return out
    finally:
        os.chdir(old)


def bank() -> dict:
    img = build_rom(BANK_ROM)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
    try:
        dump_dir = _dump_dir(tmp / "dump", img)
        sets = {name: _write_set(tmp / name, name) for name in WAV_SETS}
        cases = [_bank(c, tmp, dump_dir) for c in BANK_CASES]
        fit_cases = []
        for need, slots, keep in [
            ([["a", 100], ["b", 300], ["c", 200]], [["s1", 150, [1]], ["s2", 300, [2]], ["s3", 400, [1]], ["s4", 250, [3]]], []),
            ([["a", 100], ["b", 100]], [["s1", 100, [1, 2]], ["s2", 120, [3]], ["s3", 100, [3]]], []),
            ([["a", 500], ["b", 10]], [["s1", 100, [1]], ["s2", 20, [1]]], ["s2"]),
            ([["x", 50], ["y", 50], ["z", 50]], [["s1", 60, [4]], ["s2", 60, [4]], ["s3", 60, [5]]], []),
        ]:
            placed, short, touched = K.fit([tuple(n) for n in need], [(i, ln, set(sc)) for i, ln, sc in slots], keep)
            fit_cases.append({"need": need, "slots": slots, "keep": keep, "placed": [list(p) for p in placed],
                              "short": [list(s) for s in short], "touched": sorted(touched)})
        zones = [{"sid": "a0000002", "args": [], "out": hx(B.zone("a0000002"))},
                 {"sid": "abc", "args": [10, 20, 60, 80], "out": hx(B.zone("abc", 10, 20, 60, 80))}]
        factory = pattern(W.DESC, 13, 7)
        desc = [{"zones": [hx(B.zone("a0000002"))], "factory": hx(factory),
                 "out": hx(B.descriptor([B.zone("a0000002")], factory))},
                {"zones": [hx(B.zone("x", k, k, k)) for k in range(16)], "factory": hx(factory),
                 "out": hx(B.descriptor([B.zone("x", k, k, k) for k in range(16)], factory))}]
        return {"rom": BANK_ROM, "rom_sha256": sha(img), "wav_sets": sets, "cases": cases, "fit": fit_cases,
                "zone": zones, "descriptor": desc, "fixed_pitch_byte": K.FIXED_PITCH_BYTE, "pads": K.PADS,
                "min_per_sector": list(SL.MIN_PER_SECTOR)}
    finally:
        shutil.rmtree(tmp)


# ---- WAV in: sample_blob on variants ---------------------------------------------------------------------------
def wav_in() -> list:
    d16 = pcm(900)
    variants = [
        ("mono_22050", riff(22050, 1, 16, d16), None),
        ("stereo_44100", riff(44100, 2, 16, pcm(500, 2)), None),
        ("mono_48000", riff(48000, 1, 16, pcm(300)), None),
        ("rate_8000", riff(8000, 1, 16, pcm(10)), None),
        ("odd_data", riff(22050, 1, 16, pcm(900)[:1801]), None),
        ("stereo_part_frame", riff(22050, 2, 16, pcm(100, 2)[:398]), None),
        ("list_before_fmt", riff(22050, 1, 16, pcm(40), before=[(b"LIST", b"INFOabc")]), None),
        ("chunks_between_and_after", riff(22050, 1, 16, pcm(40), between=[(b"fact", b"\x01\x02\x03"),
                                                                           (b"smpl", bytes(36))],
                                          after=[(b"LIST", b"x")]), None),
        ("empty_data", riff(22050, 1, 16, b""), None),
        ("data_claims_more", riff(22050, 1, 16, pcm(20), data_size=4000), None),
        ("exact_fit", riff(22050, 1, 16, pcm(94)), 200),
        ("one_byte_over", riff(22050, 1, 16, pcm(95)), 200),
        ("eight_bit", riff(22050, 1, 8, bytes(range(50))), None),
        ("twenty_four_bit", riff(22050, 1, 24, bytes(range(60))), None),
        ("float32", riff(22050, 1, 32, bytes(64), tag=3), None),
        ("not_riff", b"RIFX" + bytes(40), None),
        ("not_wave", b"RIFF" + struct.pack("<I", 4) + b"AVI ", None),
        ("no_fmt", b"RIFF" + struct.pack("<I", 12) + b"WAVEdata" + struct.pack("<I", 0), None),
        ("truncated_header", riff(22050, 1, 16, pcm(10))[:30], None),
        ("rate_too_high", riff(96000 * 2, 1, 16, pcm(10)), None),
    ]
    out = []
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
    try:
        for name, b, max_len in variants:
            p = tmp / "in.wav"
            p.write_bytes(b)
            c = {"name": name, "in": hx(b), "max_len": max_len}
            try:
                blob = W.sample_blob(p, (1 << 30) if max_len is None else max_len)
                c["blob"] = hx(blob)
                c["info"] = list(K._wav_info(p))
            except W.WriteError as e:
                c["error"] = "WriteError"
                c["message"] = str(e).replace(str(p), "WAV")
            except (wave.Error, EOFError, struct.error) as e:
                c["error"] = "WavError"
            out.append(c)
        return out
    finally:
        shutil.rmtree(tmp)


# ---- the writer against the simulator, with both stubs ---------------------------------------------------------
class WriteSim(VectorSim):
    """VectorSim plus the TS sim's two write-test hooks:

    - `garble_pokes`: {k: i}: the k-th data poke into the staging buffer (counted from 0 over the sim's life) is
      stored, answered with the right sum, then its byte i flipped (a piece that did not land);
    - `note_before_ops`: [(op, nth)]: a Note On arrives just before the nth call (from 0) of stub op `op` runs
      (playing a sample re-latches the bank to `note_bank`)."""

    def __init__(self, *a, garble_pokes=None, note_before_ops=(), **k):
        self.garble_pokes = {int(x): i for x, i in (garble_pokes or {}).items()}
        self.note_before_ops = [tuple(x) for x in note_before_ops]
        self.buf_pokes, self.op_counts = 0, {}
        super().__init__(*a, **k)

    def _poke(self, pl):
        a = S.from_v7(pl[0:5])
        super()._poke(pl)
        if W.BUF <= a < W.BUF + W.STAGE:
            k, self.buf_pokes = self.buf_pokes, self.buf_pokes + 1
            if k in self.garble_pokes and not self.wedged:
                self.ram[a + self.garble_pokes[k]] ^= 0x01

    def _call(self, target):
        if target in (W.FW_CODE, W.FW_CODE_V2) and not self.wedged:
            code = struct.unpack("<I", self.ram[W.FW_PARAMS:W.FW_PARAMS + 4])[0]
            nth = self.op_counts.get(code, 0)
            self.op_counts[code] = nth + 1
            if (code, nth) in self.note_before_ops:
                self.relatch(self.note_bank)
        return super()._call(target)


def _kinds2(transcript) -> list:
    """The host's frames by kind, runs collapsed: latch, load (v1) / load2 (v2), params, call / call2, peek-nor,
    peek-buf, poke-buf, and anything else by address."""
    out = []
    for way, m in transcript:
        if way != "in":
            continue
        p = S.parse(m)
        if p is None:
            k = f"midi {m[:1].hex()}"
        else:
            op_, pl = p
            a = S.from_v7(pl[0:5]) if op_ in (S.PEEK, S.POKE, S.CALL) else None
            if op_ == S.PEEK:
                k = "peek-nor" if S.FLASH_WINDOW <= a < S.FLASH_WINDOW + S.FLASH_BANK_BYTES else \
                    "peek-buf" if W.BUF <= a < W.BUF + W.STAGE else f"peek {a:#x}"
            elif op_ == S.POKE:
                if a == S.FLASH_BANK_LATCH:
                    k = "latch"
                elif a == W.FW_PARAMS:
                    k = "params"
                elif W.FW_CODE <= a < W.FW_CODE + len(W.FLASHWRITE):
                    k = "load"
                elif W.FW_CODE_V2 <= a < W.FW_CODE_V2 + len(W.FLASHWRITE_V2):
                    k = "load2"
                elif W.BUF <= a < W.BUF + W.STAGE:
                    k = "poke-buf"
                else:
                    k = f"poke {a:#x}"
            elif op_ == S.CALL:
                k = {W.FW_CODE: "call", W.FW_CODE_V2: "call2"}.get(a, f"call {a:#x}")
            else:
                k = f"op {op_}"
        if out and out[-1][0] == k:
            out[-1][1] += 1
        else:
            out.append([k, 1])
    return out


def _tr(sim, at) -> dict:
    tr = sim.transcript[at:]
    return {"digest": digest(tr), "frames": len(tr), "kinds": _kinds2(tr), "head": [[w, hx(m)] for w, m in tr[:24]]}


class _Patched:
    """W.time -> the sim's clock and W.NOR_END -> `nor_end` while a writer function runs (as jtx-remote's tests
    do with monkeypatch)."""

    def __init__(self, clock, nor_end=None):
        self.clock, self.nor_end = clock, nor_end

    def __enter__(self):
        self.old = W.time, W.NOR_END
        W.time = self.clock
        if self.nor_end is not None:
            W.NOR_END = self.nor_end

    def __exit__(self, *a):
        W.time, W.NOR_END = self.old


def _err_of(e) -> dict:
    out = {"error": type(e).__name__, "message": str(e)}
    if isinstance(e, W.ForeignDump):
        out["sectors"] = list(e.sectors)
    return out


def stub_ops() -> dict:
    """Each op of both stubs, frame by frame, against the sim: loads, NOR writes and reads, the v2 refusals and
    error codes, the serial flash, a firmware call, peek_sector and poke_image (with their refusals)."""
    sim = WriteSim(record=True)
    sim.nor[0x100000:0x140000] = pattern(0x40000, 37, 11)
    sim.nor[0x5A0000:0x5C0000] = pattern(0x20000, 13, 5)
    sim.sf[:0x2000] = pattern(0x2000, 7, 3)
    d = S.SR18(sim)
    steps = []

    def step(name, args, fn):
        at = len(sim.transcript)
        st = {"op": name, "args": args}
        try:
            r = fn()
            st["result"] = hx(r) if isinstance(r, (bytes, bytearray)) else r
        except (W.WriteError, S.SR18Error) as e:
            st.update(_err_of(e))
        st.update(frames=_since(sim, at), bank=sim.bank, running=sim.running())
        steps.append(st)

    V1, V2 = W.V1, W.V2
    step("load_writer", ["v1"], lambda: W.load_writer(d))
    step("select_bank", [1], lambda: d.select_bank(1))
    step("op", ["v1", W.OP_COPY, 0x20, W.BUF, 0x40], lambda: W.op(d, W.OP_COPY, 0x20, W.BUF, 0x40))
    step("peek", [W.BUF, 0x40], lambda: d.peek(W.BUF, 0x40))
    step("op", ["v1", W.OP_ERASE, 0x20000, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x20000, timeout=10.0))
    step("poke", [W.BUF, hx(pattern(0x60, 3, 1))], lambda: d.poke(W.BUF, pattern(0x60, 3, 1)))
    step("op", ["v1", W.OP_PROGRAM_BUF, 0x20000, W.BUF, 0x60],
         lambda: W.op(d, W.OP_PROGRAM_BUF, 0x20000, W.BUF, 0x60, timeout=15.0))
    step("nor_hash", ["v1", 0x120000, 0x60], lambda: W.nor_hash(d, 0x120000, 0x60))
    step("nor_hash", ["v1", 0x120000, 0x20000], lambda: W.nor_hash(d, 0x120000))
    step("op", ["v1", 1, 0, 0, 0], lambda: W.op(d, 1))
    step("op", ["v1", W.OP_SF_WRITE, 0x100, W.BUF, 0x60], lambda: W.op(d, W.OP_SF_WRITE, 0x100, W.BUF, 0x60))
    step("poke_image", ["v1", W.FF_PAGE_AT, "ff" * 256, None], lambda: W.poke_image(d, W.FF_PAGE_AT, b"\xff" * 256))
    step("op", ["v1", W.OP_SF_WRITE, 0x1000, W.FF_PAGE_AT, W.FILL | 0x800],
         lambda: W.op(d, W.OP_SF_WRITE, 0x1000, W.FF_PAGE_AT, W.FILL | 0x800))
    step("op", ["v1", W.OP_SF_READ, 0x0F80, W.BUF, 0x100], lambda: W.op(d, W.OP_SF_READ, 0x0F80, W.BUF, 0x100))
    step("peek", [W.BUF, 0x100], lambda: d.peek(W.BUF, 0x100))
    step("op", ["v1", W.OP_CALL, W.START, 0, 0], lambda: W.op(d, W.OP_CALL, W.START, 0, 0, timeout=5.0))
    step("op", ["v1", W.OP_CALL, W.STOP, 0, 0], lambda: W.op(d, W.OP_CALL, W.STOP, 0, 0, timeout=5.0))
    step("op", ["v1", W.OP_CALL, W.BROADCAST, W.KEY_DOWN, W.KEYS["SONG"]],
         lambda: W.op(d, W.OP_CALL, W.BROADCAST, W.KEY_DOWN, W.KEYS["SONG"]))
    step("peek", [W.CUR_PLAYER, 4], lambda: d.peek(W.CUR_PLAYER, 4))
    step("peek_sector", ["v1", 0x120000, 0x400], lambda: W.peek_sector(d, 0x120000, 0x400))
    step("poke_image", ["v1", W.BUF, hx(pattern(400, 5, 9)), None], lambda: W.poke_image(d, W.BUF, pattern(400, 5, 9)))
    base = pattern(400, 5, 9)
    new = bytearray(base)
    new[100] ^= 0xFF
    new[399] ^= 0xFF
    step("poke_image", ["v1", W.BUF, hx(new), hx(base)], lambda: W.poke_image(d, W.BUF, bytes(new), base))
    step("poke_image", ["v1", 0x1F3000, "00", None], lambda: W.poke_image(d, 0x1F3000, b"\x00"))
    step("poke_image", ["v1", 0x1FFFF0, "00" * 32, None], lambda: W.poke_image(d, 0x1FFFF0, bytes(32)))
    step("ram_hash", ["v1", W.BUF, 400], lambda: W.ram_hash(d, W.BUF, 400))

    step("load_writer", ["v2"], lambda: W.load_writer(d, V2))
    step("op", ["v2", W.OP_VERSION, 0, 0, 0], lambda: W.op(d, W.OP_VERSION, stub=V2))
    step("op", ["v1", W.OP_VERSION, 0, 0, 0], lambda: W.op(d, W.OP_VERSION))
    step("nor_hash", ["v2", 0x5A0000, 0x20000], lambda: W.nor_hash(d, 0x5A0000, stub=V2))
    step("nor_hash", ["v2", 0x40000, 0x100], lambda: W.nor_hash(d, 0x40000, 0x100, stub=V2))
    step("nor_hash", ["v2", 0xFFF00, 0x200], lambda: W.nor_hash(d, 0xFFF00, 0x200, stub=V2))
    step("op", ["v2", W.OP_NOR_HASH, 0x40000, 0, 0x101], lambda: W.op(d, W.OP_NOR_HASH, 0x40000, 0, 0x101, stub=V2))
    step("op", ["v2", W.OP_COPY, 0x5A0000, W.BUF, 0x60], lambda: W.op(d, W.OP_COPY, 0x5A0000, W.BUF, 0x60, stub=V2))
    step("op", ["v2", W.OP_COPY, 0x40000, W.BUF, 0x60], lambda: W.op(d, W.OP_COPY, 0x40000, W.BUF, 0x60, stub=V2))
    step("op", ["v2", W.OP_ERASE, 0x5A0000, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x5A0000, timeout=10.0, stub=V2))
    step("op", ["v2", W.OP_ERASE, 0x60000, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x60000, stub=V2))
    step("op", ["v2", W.OP_ERASE, 0x5A0100, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x5A0100, stub=V2))
    step("op", ["v2", W.OP_ERASE, 0x2000000, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x2000000, stub=V2))
    step("poke", [W.BUF, hx(pattern(0x60, 11, 2))], lambda: d.poke(W.BUF, pattern(0x60, 11, 2)))
    step("op", ["v2", W.OP_PROGRAM_BUF, 0x5A0020, W.BUF, 0x60],
         lambda: W.op(d, W.OP_PROGRAM_BUF, 0x5A0020, W.BUF, 0x60, stub=V2))
    step("op", ["v2", W.OP_PROGRAM_BUF, 0x5A0010, W.BUF, 0x60],
         lambda: W.op(d, W.OP_PROGRAM_BUF, 0x5A0010, W.BUF, 0x60, stub=V2))
    step("op", ["v2", W.OP_PROGRAM_BUF, 0x5FFFE0, W.BUF, 0x40],
         lambda: W.op(d, W.OP_PROGRAM_BUF, 0x5FFFE0, W.BUF, 0x40, stub=V2))
    step("op", ["v2", W.OP_NOR_HASH, 0x5A0000, 0, 0x80], lambda: W.op(d, W.OP_NOR_HASH, 0x5A0000, 0, 0x80, stub=V2))
    step("op", ["v2", 1, 0, 0, 0], lambda: W.op(d, 1, stub=V2))
    step("op", ["v2", 2, 0, 0, 0], lambda: W.op(d, 2, stub=V2))
    step("op", ["v2", 0x55, 0, 0, 0], lambda: W.op(d, 0x55, stub=V2))
    step("op", ["v2", W.OP_HASH, 0, W.BUF, 0x60], lambda: W.op(d, W.OP_HASH, 0, W.BUF, 0x60, stub=V2))
    step("op", ["v2", W.OP_SF_READ, 0x100, W.BUF, 0x60], lambda: W.op(d, W.OP_SF_READ, 0x100, W.BUF, 0x60, stub=V2))
    step("peek_sector", ["v2", 0x5A0000, 0x8400], lambda: W.peek_sector(d, 0x5A0000, 0x8400, stub=V2))
    step("poke_image", ["v2", W.FW_CODE_V2 - 16, "00" * 32, None],
         lambda: W.poke_image(d, W.FW_CODE_V2 - 16, bytes(32), stub=V2))
    step("poke_image", ["v2", W.BUF, hx(pattern(100, 3, 3)), None],
         lambda: W.poke_image(d, W.BUF, pattern(100, 3, 3), stub=V2))
    step("nor_hash", ["v2", 0x1FFFF00, 0x200], lambda: W.nor_hash(d, 0x1FFFF00, 0x200, stub=V2))
    step("nor_hash", ["v2", 0x5A0000, 0x81], lambda: W.nor_hash(d, 0x5A0000, 0x81, stub=V2))
    sim.dma_stuck = True
    step("op", ["v2", W.OP_ERASE, 0x5A0000, 0, 0], lambda: W.op(d, W.OP_ERASE, 0x5A0000, stub=V2))
    step("op", ["v2", W.OP_NOR_HASH, 0x5A0000, 0, 0x80], lambda: W.op(d, W.OP_NOR_HASH, 0x5A0000, 0, 0x80, stub=V2))
    sim.dma_stuck = False
    sim.shadow_bank = 3
    step("op", ["v2", W.OP_NOR_HASH, 0x5A0000, 0, 0x80], lambda: W.op(d, W.OP_NOR_HASH, 0x5A0000, 0, 0x80, stub=V2))
    sim.shadow_bank = 0
    sim.power_cycle()
    step("load_writer", ["v2"], lambda: W.load_writer(d, V2))
    return {"steps": steps, "nor_sha256": sim.nor_sha256(), "sf_sha256": sim.sf_sha256(),
            "violations": len(sim.violations), "fn_calls": [list(x) for x in sim.fn_calls],
            "constants": {"FLASHWRITE_V2": hx(W.FLASHWRITE_V2), "FW_CODE_V2": W.FW_CODE_V2, "V2_SIG": W.V2_SIG,
                          "E_RANGE": W.E_RANGE, "E_ALIGN": W.E_ALIGN, "E_TIMEOUT": W.E_TIMEOUT, "E_BUSY": W.E_BUSY,
                          "E_OP": W.E_OP, "V2_ERRORS": {str(k): v for k, v in W.V2_ERRORS.items()},
                          "OP_NOR_HASH": W.OP_NOR_HASH, "OP_VERSION": W.OP_VERSION, "FF_PAGE_AT": W.FF_PAGE_AT,
                          "SF_PAGE": W.SF_PAGE, "FILL": W.FILL, "NOR_END": W.NOR_END, "TOC_SECTOR": W.TOC_SECTOR,
                          "FF_PIECE": W.FF_PIECE, "BROADCAST": W.BROADCAST, "KEY_DOWN": W.KEY_DOWN,
                          "KEY_UP": W.KEY_UP, "START": W.START, "STOP": W.STOP, "CONTINUE": W.CONTINUE,
                          "LOCATE": W.LOCATE, "KEYS": dict(W.KEYS)}}


# ---- the remote panel: Panel against the simulator (screen, running, keys through the idle bytes) -----------------
def panel() -> dict:
    """jtx-remote's `Panel` frame by frame against the sim: the screen and running reads, keys by name and by code
    through the idle key bytes (no writer: PLAY and STOP move the sim's running flag and screen), the refused RECORD
    SETUP (no frames), a key held with key_down while another is pressed (MUTE + BASS toggles the bass mute), a chord
    (MUTE + DRUM), DRUM alone (selects the layer), the auto-repeat refusal, a stuck key refused and cleared, and the
    key table with the codes seen to work on a unit. Every sleep is the sim's clock."""
    sim = WriteSim(record=True, screen="PUMP00")
    d = S.SR18(sim)
    steps = []
    p = None

    def step(name, args, fn):
        at = len(sim.transcript)
        st = {"op": name, "args": args}
        try:
            st["result"] = fn()
        except (W.WriteError, S.SR18Error) as e:
            st.update(_err_of(e))
        st.update(frames=_since(sim, at), running=sim.running(), t=round(sim.clock.t, 9),
                  key_events=[list(x) for x in sim.key_events])
        steps.append(st)

    def make():
        nonlocal p
        p = W.Panel(d, clock=sim.clock)

    def stuck():
        sim.ram[VK.IDLE + 5] = 0x7F                  # an earlier run left MUTE held

    step("panel", [], make)
    step("screen", [], lambda: p.screen())
    step("running", [], lambda: p.running())
    step("press", ["PLAY"], lambda: p.press("PLAY"))
    step("screen", [], lambda: p.screen())
    step("running", [], lambda: p.running())
    step("press", ["stop"], lambda: p.press("stop"))
    step("screen", [], lambda: p.screen())
    step("press", [W.KEYS["PAD1"]], lambda: p.press(W.KEYS["PAD1"]))
    step("press", ["NUM0"], lambda: p.press("NUM0"))
    step("press", ["RECSET"], lambda: p.press("RECSET"))
    step("press", [9], lambda: p.press(9))
    # a held key: key-down alone, another key pressed meanwhile, then key-up; the refusals hold for both halves
    step("key_down", ["MUTE"], lambda: p.key_down("MUTE"))
    step("press", ["BASS"], lambda: p.press("BASS"))
    step("key_up", [W.KEYS["MUTE"]], lambda: p.key_up(W.KEYS["MUTE"]))
    step("settle", [0.1], lambda: sim.settle(0.1))
    step("peek", [VK.MUTES, 3], lambda: hx(d.peek(VK.MUTES, 3)))
    step("chord", ["MUTE", "DRUM"], lambda: p.chord("MUTE", "DRUM"))
    step("settle", [0.1], lambda: sim.settle(0.1))
    step("peek", [VK.MUTES, 3], lambda: hx(d.peek(VK.MUTES, 3)))
    step("press", ["PERC"], lambda: p.press("PERC"))
    step("peek", [S.SETUP_BASE, 1], lambda: hx(d.peek(S.SETUP_BASE, 1)))
    step("key_down", ["TAP"], lambda: p.key_down("TAP"))
    step("press", ["INC"], lambda: p.press("INC"))
    step("press", ["DEC"], lambda: p.press("DEC"))
    step("press", ["INC"], lambda: p.press("INC"))
    step("key_up", ["TAP"], lambda: p.key_up("TAP"))
    step("key_down", ["INC"], lambda: p.key_down("INC"))
    step("chord", ["MUTE", "RECSET"], lambda: p.chord("MUTE", "RECSET"))
    step("key_down", ["RECSET"], lambda: p.key_down("RECSET"))
    step("key_up", [9], lambda: p.key_up(9))
    step("key_down", [49], lambda: p.key_down(49))
    step("key_up", ["nokey"], lambda: p.key_up("nokey"))
    step("stuck", [], stuck)
    step("press", ["DRUM"], lambda: p.press("DRUM"))
    step("clear_stuck", [], lambda: p.keys.clear_stuck())
    step("press", ["DRUM"], lambda: p.press("DRUM"))
    step("settle", [0.1], lambda: sim.settle(0.1))
    step("peek", [VK.RAW, 32], lambda: hx(d.peek(VK.RAW, 32)))
    step("peek", [W.SCREEN, 24], lambda: hx(d.peek(W.SCREEN, 24)))
    return {"steps": steps, "fn_calls": [list(x) for x in sim.fn_calls], "violations": len(sim.violations),
            "keys": dict(W.KEYS), "tested": sorted(W.TESTED_KEYS), "refused": sorted(W.REFUSED_KEYS),
            "virtual_tested": sorted(VK.VIRTUAL_TESTED), "auto_repeat": sorted(VK.AUTO_REPEAT),
            "playing_text": M.PLAYING_TEXT, "tempo": sim.tempo,
            "constants": {"RAW": VK.RAW, "IDLE": VK.IDLE, "BITMAP": VK.BITMAP, "REPORTED": VK.REPORTED,
                          "MUTES": VK.MUTES, "ROWS": VK.ROWS, "IDLE_KEYS": VK.IDLE_KEYS, "FLIP_WAIT": VK.FLIP_WAIT,
                          "RELEASE_WAIT": VK.RELEASE_WAIT, "PRESS_HOLD": VK.PRESS_HOLD,
                          "REPEAT_SAFE": VK.REPEAT_SAFE, "REPEATS_AFTER": VK.REPEATS_AFTER,
                          "FOOTSWITCH_AT_BOOT": M.FOOTSWITCH_AT_BOOT, "ACCEPT_LONE": M.ACCEPT_LONE,
                          "ACCEPT_MULTI": M.ACCEPT_MULTI, "RELEASE_HOLD": M.RELEASE_HOLD,
                          "REPEAT_FIRST": M.REPEAT_FIRST, "REPEAT_EVERY": M.REPEAT_EVERY,
                          "MIN_AFTER_DOWN": M.MIN_AFTER_DOWN, "MIN_AFTER_UP": M.MIN_AFTER_UP}}


RMW_AT = 0xA0000


def _rmw_target(img: bytes) -> bytes:
    """The bank ROM's sector 0xA0000 with pieces 0 and 2 changed and piece 3 all 0xFF."""
    t = bytearray(img[RMW_AT:RMW_AT + W.SECTOR])
    t[0x10:0x30] = bytes(range(32))
    t[0x10000 + 5] ^= 0x5A
    t[0x18000:0x20000] = b"\xff" * W.STAGE
    return bytes(t)


RMW_CASES = [
    {"name": "v1", "stub": "v1"},
    {"name": "v2", "stub": "v2"},
    {"name": "v2_bank5", "stub": "v2", "at": 0x5A0000},
    {"name": "v1_wrong_base", "stub": "v1", "base": "target"},
    {"name": "v2_wrong_base", "stub": "v2", "base": "target"},
    {"name": "v1_garbled_then_again", "stub": "v1", "garble_pokes": {"0": 7}, "again": True},
    {"name": "v2_garbled_then_again", "stub": "v2", "garble_pokes": {"1": 40}, "again": True},
    {"name": "v2_dma_stuck", "stub": "v2", "dma_stuck": True},
    {"name": "v2_below_sound_rom", "stub": "v2", "at": 0x60000},
    {"name": "v1_note_before_erase", "stub": "v1", "note_before_ops": [[W.OP_ERASE, 0]]},
    {"name": "v2_note_before_erase", "stub": "v2", "note_before_ops": [[W.OP_ERASE, 0], [W.OP_PROGRAM_BUF, 1]]},
]


def rmw() -> list:
    img = build_rom(BANK_ROM)
    out = []
    for c in RMW_CASES:
        at = c.get("at", RMW_AT)
        sim = WriteSim(nor=img, record=True, garble_pokes=c.get("garble_pokes"),
                       note_before_ops=c.get("note_before_ops", ()))
        if at != RMW_AT and at >= W.SOUNDROM_LO:
            sim.nor[at:at + W.SECTOR] = img[RMW_AT:RMW_AT + W.SECTOR]
        sim.dma_stuck = c.get("dma_stuck", False)
        d = S.SR18(sim, reply_timeout=0.2)
        stub = W.STUBS[c["stub"]]
        target = _rmw_target(img)
        base = target if c.get("base") == "target" else img[RMW_AT:RMW_AT + W.SECTOR]
        runs = []
        with _Patched(sim.clock):
            W.load_writer(d, stub)
            for k in range(2 if c.get("again") else 1):
                at0 = len(sim.transcript)
                logs, r = [], {}
                try:
                    if k:
                        base = W.peek_sector(d, at, stub=stub)
                        r["base_sha256"] = sha(base)
                    W.rmw_sector(d, at, target, base, log=logs.append, stub=stub)
                except (W.WriteError, S.SR18Error) as e:
                    r.update(_err_of(e))
                r.update(_tr(sim, at0), logs=logs, bank=sim.bank,
                         sector_sha256=sha(sim.nor[at:at + W.SECTOR]) if at >= 0 else None,
                         nor_sha256=sim.nor_sha256(), violations=len(sim.violations))
                runs.append(r)
        out.append({**c, "at": at, "target_sha256": sha(target), "runs": runs})
    return out


# ---- install / factory_rom over the bank builder's outputs ------------------------------------------------------
INSTALL_CASES = [
    {"name": "v1_fresh", "runs": [{"do": "install", "build": "three", "stub": "v1"}]},
    {"name": "v2_fresh", "runs": [{"do": "install", "build": "three", "stub": "v2"}]},
    {"name": "again_is_a_no_op", "runs": [{"do": "install", "build": "three", "stub": "v1"},
                                          {"do": "install", "build": "three", "stub": "v1"}]},
    {"name": "over_an_earlier_song", "runs": [
        {"do": "install", "build": "three", "stub": "v1"},
        {"do": "install", "build": "second_song", "stub": "v1"},
        {"do": "install", "build": "second_song", "stub": "v1", "was": ["three"]}]},
    {"name": "over_an_earlier_song_v2", "runs": [
        {"do": "install", "build": "three", "stub": "v2"},
        {"do": "install", "build": "second_song", "stub": "v2", "was": ["three"]}]},
    {"name": "stopped_then_again_v1", "garble_pokes": {"0": 3}, "runs": [
        {"do": "install", "build": "three", "stub": "v1"}, {"do": "install", "build": "three", "stub": "v1"}]},
    {"name": "stopped_then_again_v2", "garble_pokes": {"2": 3}, "runs": [
        {"do": "install", "build": "three", "stub": "v2"}, {"do": "install", "build": "three", "stub": "v2"}]},
    {"name": "foreign_sector", "poke_nor": [[0xE0100, "00"]], "runs": [
        {"do": "install", "build": "three", "stub": "v1"},
        {"do": "install", "build": "three", "stub": "v1", "put_back": 1}]},
    {"name": "note_hazard_v1", "note_before_ops": [[W.OP_ERASE, 1]], "runs": [
        {"do": "install", "build": "three", "stub": "v1"}]},
    {"name": "note_hazard_v2", "note_before_ops": [[W.OP_ERASE, 1], [W.OP_PROGRAM_BUF, 2]], "runs": [
        {"do": "install", "build": "three", "stub": "v2"}]},
    {"name": "factory_rom", "runs": [
        {"do": "install", "build": "override_span", "stub": "v1"},
        {"do": "factory_rom", "go": False, "stub": "v1"},
        {"do": "factory_rom", "go": True, "stub": "v1"},
        {"do": "factory_rom", "go": True, "stub": "v1", "was": ["override_span"]},
        {"do": "factory_rom", "go": False, "stub": "v1"}]},
    {"name": "factory_rom_v2", "runs": [
        {"do": "install", "build": "minimal", "stub": "v2"},
        {"do": "factory_rom", "go": True, "stub": "v2", "put_back": 3}]},
    # a piece a power cut or a failed verify left as neither the target's nor erased: the journal's `allow`
    {"name": "journal_allows_v1", "poke_nor": [[0xE0100, "00"]], "runs": [
        {"do": "install", "build": "three", "stub": "v1", "allow": [0xC0000]},
        {"do": "install", "build": "three", "stub": "v1", "allow": [0xE0000]}]},
    {"name": "journal_allows_v2", "poke_nor": [[0xE0100, "00"]], "runs": [
        {"do": "install", "build": "three", "stub": "v2", "allow": [0xE0000]}]},
    # an earlier build's run that stopped part-way (`part_of`: [build, k]: its k-th sector erased, then its pieces
    # up to and including the first that differs from the dump programmed): explained by `was`
    {"name": "factory_rom_after_a_stopped_build", "part_of": ["override_span", 0], "runs": [
        {"do": "factory_rom", "go": True, "stub": "v1"},
        {"do": "factory_rom", "go": True, "stub": "v1", "was": ["override_span"]}]},
    {"name": "install_after_a_stopped_build_v2", "part_of": ["three", 0], "runs": [
        {"do": "install", "build": "second_song", "stub": "v2"},
        {"do": "install", "build": "second_song", "stub": "v2", "was": ["three"]}]},
]


def _part_of(dump_dir, img, build, k):
    """(sector, bytes) an earlier build's run leaves when it stops part-way through its k-th sector."""
    _, plan, _ = W.plan_install(str(dump_dir), build, build / "keymaps_nor.tsv")
    sabs, target = plan[k]
    first = next(o for o in range(0, W.SECTOR, W.STAGE)
                 if target[o:o + W.STAGE] != img[sabs + o:sabs + o + W.STAGE])
    out = bytearray(b"\xff" * W.SECTOR)
    out[:first + W.STAGE] = target[:first + W.STAGE]
    assert bytes(out) != target and bytes(out) != img[sabs:sabs + W.SECTOR]
    return sabs, bytes(out)


def install() -> dict:
    img = build_rom(BANK_ROM)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
    try:
        dump_dir = _dump_dir(tmp / "dump", img)
        for name in WAV_SETS:
            _write_set(tmp / name, name)
        builds = {}
        for c in BANK_CASES:
            if c["name"] in ("three", "second_song", "override_span", "minimal"):
                _bank(c, tmp, dump_dir)
                builds[c["name"]] = tmp / ("out_" + c["name"])
        out = []
        for c in INSTALL_CASES:
            sim = WriteSim(nor=img, record=True, garble_pokes=c.get("garble_pokes"),
                           note_before_ops=c.get("note_before_ops", ()))
            for at, h in c.get("poke_nor", []):
                sim.nor[at:at + len(bytes.fromhex(h))] = bytes.fromhex(h)
            part = {}
            if "part_of" in c:
                at, b = _part_of(dump_dir, img, builds[c["part_of"][0]], c["part_of"][1])
                sim.nor[at:at + W.SECTOR] = b
                part = {"part_at": at, "part_sha256": sha(b)}
            d = S.SR18(sim, reply_timeout=0.2)
            runs = []
            for r in c["runs"]:
                stub = W.STUBS[r["stub"]]
                was = [(builds[b], builds[b] / "keymaps_nor.tsv") for b in r.get("was", [])]
                at0 = len(sim.transcript)
                logs, res = [], {}
                with _Patched(sim.clock, BANK_NOR_END):
                    try:
                        if r["do"] == "install":
                            b = builds[r["build"]]
                            W.install(d, str(dump_dir), b, b / "keymaps_nor.tsv", log=logs.append, was=was,
                                      stub=stub, put_back=r.get("put_back", 0), allow=r.get("allow", ()))
                        else:
                            res["bad"] = W.factory_rom(d, str(dump_dir), go=r["go"], log=logs.append, was=was,
                                                       stub=stub, put_back=r.get("put_back", 0),
                                                       allow=r.get("allow", ()))
                    except (W.WriteError, S.SR18Error) as e:
                        res.update(_err_of(e))
                res.update(_tr(sim, at0), logs=logs, bank=sim.bank, nor_sha256=sim.nor_sha256(),
                           rom_sha256=sha(sim.nor[:BANK_NOR_END]), violations=len(sim.violations))
                runs.append({**r, **res})
            out.append({**c, **part, "runs": runs})
        return {"nor_end": BANK_NOR_END, "dump_sha256": sha(img), "cases": out}
    finally:
        shutil.rmtree(tmp)


# ---- check_factory: the sound ROM against a known factory set's sector hashes ----------------------------------
FACTORY_CASES = [
    {"name": "factory_v1", "stub": "v1", "table": "sim"},
    {"name": "factory_v2", "stub": "v2", "table": "sim"},
    {"name": "one_sector_v1", "stub": "v1", "table": "sim", "poke_nor": [[0xA0010, "00"]]},
    {"name": "one_sector_v2", "stub": "v2", "table": "sim", "poke_nor": [[0xA0010, "00"]]},
    {"name": "two_sectors", "stub": "v1", "table": "sim", "poke_nor": [[0x80000, "00"], [0xE0000, "00"]]},
    {"name": "three_sectors_unknown", "stub": "v1", "table": "sim",
     "poke_nor": [[0x80000, "00"], [0xA0000, "00"], [0xE0000, "00"]]},
    {"name": "note_mid_sweep_v1", "stub": "v1", "table": "sim", "note_before_ops": [[5, 1]], "note_bank": 7},
    {"name": "note_and_edit_v1", "stub": "v1", "table": "sim", "note_before_ops": [[5, 1]], "note_bank": 7,
     "poke_nor": [[0xC0010, "00"]]},
    {"name": "another_sound_rom", "stub": "v1", "table": "other"},
    {"name": "the_embedded_set_on_a_small_rom", "stub": "v1", "table": "v106d"},
]


def factory() -> dict:
    """jtx-remote `check_factory` against the simulator: the bank builder's ROM as the unit's, checked against a
    set made from that ROM ("sim"), from another image ("other": pattern(0x100000, 7, 3)) and the embedded SOUNDROM
    V1.06d set (refused: 252 hashes for a 4-sector sweep). Also the embedded set itself (hashes only, no ROM bytes),
    for the page's copy of it."""
    from jtxremote.devices import sr18_factory as FT
    img = build_rom(BANK_ROM)
    with _Patched(M.SimClock(), BANK_NOR_END):
        tables = {"sim": FT.table_from_image(img, "sim"),
                  "other": FT.table_from_image(pattern(BANK_NOR_END, 7, 3), "other"),
                  "v106d": FT.SOUNDROM_V106D}
    out = []
    for c in FACTORY_CASES:
        sim = WriteSim(nor=img, record=True, note_before_ops=c.get("note_before_ops", ()),
                       note_bank=c.get("note_bank", 0x10))
        for at, h in c.get("poke_nor", []):
            sim.nor[at:at + len(bytes.fromhex(h))] = bytes.fromhex(h)
        d = S.SR18(sim, reply_timeout=0.2)
        logs, seen, res = [], [], {}
        with _Patched(sim.clock, BANK_NOR_END):
            try:
                res["report"] = W.check_factory(d, tables[c["table"]], stub=W.STUBS[c["stub"]], log=logs.append,
                                                progress=lambda k, n: seen.append([k, n]))
            except (W.WriteError, S.SR18Error) as e:
                res.update(_err_of(e))
        res.update(_tr(sim, 0), logs=logs, progress=seen, bank=sim.bank, nor_sha256=sim.nor_sha256(),
                   violations=len(sim.violations))
        out.append({**c, **res})
    v = FT.SOUNDROM_V106D
    return {"nor_end": BANK_NOR_END, "dump_sha256": sha(img),
            "tables": {k: {"name": t.name, "hashes": list(t.hashes)} for k, t in tables.items() if k != "v106d"},
            "v106d": {"name": v.name, "provenance": v.provenance, "sha256": v.sha256, "hashes": list(v.hashes)},
            "cases": out}


# ---- restore (the serial flash) ----------------------------------------------------------------------------------
def restore() -> dict:
    img = build_rom(BANK_ROM)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix="sr18-vectors-"))
    try:
        dump_dir = _dump_dir(tmp / "dump", img)
        _write_set(tmp / "A", "A")
        _bank(BANK_CASES[0], tmp, dump_dir)
        syx = (tmp / "out_three" / "restore.syx").read_bytes()
    finally:
        shutil.rmtree(tmp)
    msgs = F.split_messages(syx)
    bad_block = bytearray(64)
    bad_block[:4] = struct.pack("<I", 1 | 0 << 4 | 0 << 11 | 61 << 23 | 1 << 31)
    image_cases = {
        "bank": syx,
        "no_end": b"".join(msgs[:-1]),
        "count_wrong": b"".join(msgs[:-1]) + F.message(F.END, F.pack_k1((len(msgs) - 1).to_bytes(2, "little"))),
        "freed_block": b"".join(F.restore_messages([bytes(bad_block)])),
        "junk_after": syx + b"\x00\x01",
        "empty_file": b"",
        "not_restore": b"".join(msgs[1:]),
        "empty_dump": b"".join(F.restore_messages([])),
        "two_files": b"".join(F.restore_messages(F.allocate({(F.SETUP, 0): F.setup_file(None),
                                                              (F.SONG, 3): F.Song("AB", 99, [F.Step(1)]).file()}))),
    }
    images = []
    for name, b in image_cases.items():
        c = {"name": name, "syx": hx(b)}
        try:
            n, im = W.restore_image(b)
            c.update(blocks=n, len=len(im), sha256=sha(im))
        except W.WriteError as e:
            c.update(error="WriteError", message=str(e))
        except Exception as e:                       # noqa: BLE001 (the Python's own parse errors)
            c.update(error=type(e).__name__)
        try:                                          # checked against a 128 KB user memory (2048 blocks)
            c["fs_128kb"] = W.restore_image(b, 0x20000 // 64)[0]
        except W.WriteError as e:
            c["fs_128kb"] = str(e)
        images.append(c)
    runs = []
    for name, sf_len, syx_ in (("bank_1mb", 0x100000, syx), ("bank_128kb", 0x20000, syx),
                               ("two_files", 0x100000, image_cases["two_files"])):
        sim = WriteSim(record=True, sf=pattern(sf_len, 7, 3))
        d = S.SR18(sim, reply_timeout=0.2)
        logs, r = [], {"name": name, "sf_len": sf_len}
        with _Patched(sim.clock):
            try:
                W.restore(d, syx_, log=logs.append)
            except (W.WriteError, S.SR18Error) as e:
                r.update(_err_of(e))
        r.update(_tr(sim, 0), logs=logs, sf_sha256=sim.sf_sha256(), violations=len(sim.violations))
        runs.append(r)
    return {"images": images, "runs": runs}


# ---- the screen's indicators and the panel lights: sr18_display.decode, and Panel.display against the sim ---------
def display() -> dict:
    """`sr18_display.decode` on made-up bytes (every word-0 bit alone, blink masks, the quantize and swing values,
    the octave, the cursor, bit 7 and non-digits in the text, every light value, the virtual REC), and
    `Panel.display` frame by frame against the sim with those bytes put in its RAM (three peeks)."""
    def glass(f0=b"", f1=b"", f2=b"", f3=b"", cursor=0xFF):
        g = bytearray(24)
        g[0:8] = f0.ljust(8, b" ")[:8]
        g[9:15] = f1.ljust(6, b" ")[:6]
        g[16:18] = f2.ljust(2, b" ")[:2]
        g[19:22] = f3.ljust(3, b" ")[:3]
        g[23] = cursor
        return bytes(g)

    def case(w0, w1, g, blink, leds):
        a = struct.pack("<II", w0, w1) + g
        b = struct.pack("<I", blink)
        return {"a": hx(a), "b": hx(b), "c": hx(bytes(leds)), "out": DS.decode(a, b, bytes(leds))}

    pads_on = bytearray(25)
    for i in DS.PAD_LEDS:
        pads_on[i] = 1
    cases = [case(1 << bit, 0, glass(), 0, bytes(25)) for bit in range(32)]
    cases += [case(1 << bit, 0, glass(), 1 << bit, bytes(25)) for bit in (11, 12, 19)]
    cases += [case(1 << 9 | 1 << 13, q | s, glass(), 0, bytes(25))
              for q, s in [(0x01, 0x200), (0x11, 0x080), (0x09, 0x040), (0x19, 0x100), (0x0D, 0), (0x1D, 0),
                           (0x0F, 0), (0x1F, 0), (0x20, 0), (0x3F, 0x3C0), (0, 0)]]
    cases += [case(1 << 20 | 1 << 19, w1, glass(), 0, bytes(25)) for w1 in (0x400, 0x800, 0xC00)]
    cases.append(case(1 << 7 | 1 << 4 | 1 << 6 | 1 << 28 | 1 << 9 | 1 << 13 | 1 << 12, 0x0D | 0x200,
                      glass(b"Rock 1", b"", b"00", b"120"), 1 << 12 | 1 << 11, pads_on))
    cases.append(case(0xFFFFFFFF, 0xFFFFFFFF, glass(b"\xc1B\x00\x7f\x1f~", b"ab\xffcd", b"9A", b"-0/", 3),
                      0x55555555, bytes(range(25))))
    for v in (0, 1, 2, 3, 4, 5, 6, 7, 0x80, 0xFF):
        leds = bytearray([v] * 25)
        cases.append(case(0, 0, glass(), 0, leds))
        leds[24] = 0
        cases.append(case(0, 0, glass(), 0, leds))
    leds = bytearray(25)
    leds[8] = 1
    leds[24] = 5
    cases.append(case(0, 0, glass(b"PRACTICE"), 0, leds))

    sim = WriteSim(record=True)
    d = S.SR18(sim)
    a = struct.pack("<II", 1 << 24 | 1 << 7 | 1 << 12, 0) + glass(b"BEAT 001", b"", b"12", b"098")
    sim.ram[DS.WORDS:DS.WORDS + 32] = a
    sim.ram[DS.BLINK:DS.BLINK + 4] = struct.pack("<I", 1 << 12)
    sim.ram[DS.LEDS:DS.LEDS + 25] = bytes([1, 0, 5] + [0] * 13 + [1, 0, 5] + [0] * 6)
    at = len(sim.transcript)
    out = W.Panel(d, clock=sim.clock).display()
    run = {"ram": {"words": hx(a), "blink": hx(bytes(sim.ram[DS.BLINK:DS.BLINK + 4])),
                   "leds": hx(bytes(sim.ram[DS.LEDS:DS.LEDS + 25]))},
           "frames": _since(sim, at), "out": out}
    return {"constants": {"MODEL": DS.MODEL, "GLASS": DS.GLASS, "WORDS": DS.WORDS, "BLINK": DS.BLINK, "LEDS": DS.LEDS,
                          "LED_COUNT": DS.LED_COUNT, "READS": [list(r) for r in DS.READS], "WORD0": {str(k): v for k, v in DS.WORD0.items()},
                          "QUANTIZE": {str(k): v for k, v in DS.QUANTIZE.items()}, "SWING": {str(k): v for k, v in DS.SWING.items()},
                          "LED_NAMES": {str(k): v for k, v in DS.LED_NAMES.items()}, "PAD_LEDS": list(DS.PAD_LEDS)},
            "cases": cases, "run": run}


def main() -> None:
    files = {
        "codec.json": codec(),
        "hash16.json": hash16(),
        "monitor.json": [run_case(c) for c in CASES],
        "sim_raw.json": sim_raw(),
        "sr18file.json": sr18file(),
        "stub.json": stub(),
        "dump.json": dump(),
        "soundrom.json": soundrom(),
        "wav.json": wav(),
        "dumpstore.json": dumpstore(),
        "firmware.json": firmware(),
        "download.json": download(),
        "loader_sim.json": loader_sim(),
        "write_stub.json": stub_ops(),
        "panel.json": panel(),
        "display.json": display(),
        "rmw.json": rmw(),
        "install.json": install(),
        "factory.json": factory(),
        "restore.json": restore(),
        "bank.json": bank(),
        "wav_in.json": wav_in(),
    }
    sums = {}
    for name, data in files.items():
        text = json.dumps(data, indent=1, sort_keys=True) + "\n"
        (HERE / name).write_text(text)
        sums[name] = hashlib.sha256(text.encode()).hexdigest()
    manifest = {
        "jtx_remote": {"repo": "https://github.com/jonnosan/jtx-remote", "commit": SHA},
        "generator": GENERATOR,
        "files": sums,
        "constants": {"MON_VER": M.SimSR18.MON_VER, "MON_SIG": M.SimSR18.MON_SIG, "FW_CODE": W.FW_CODE,
                      "FW_PARAMS": W.FW_PARAMS, "FLASHWRITE_sha256": hashlib.sha256(W.FLASHWRITE).hexdigest(),
                      "FLASHWRITE_len": len(W.FLASHWRITE), "SCREEN": W.SCREEN, "RUNNING": W.RUNNING,
                      "CUR_PLAYER": W.CUR_PLAYER, "SONG_MGR": W.SONG_MGR, "FILESYS_PTR": W.FILESYS_PTR,
                      "SETUP_BASE": S.SETUP_BASE, "RUN": W.RUN, "BUF": W.BUF, "STAGE": W.STAGE,
                      "SAVE_SETUP": S.SAVE_SETUP, "FLASH_WINDOW": S.FLASH_WINDOW,
                      "FLASH_BANK_LATCH": S.FLASH_BANK_LATCH, "FLASH_BANK_BYTES": S.FLASH_BANK_BYTES,
                      "FLASH_NUM_BANKS": S.FLASH_NUM_BANKS, "CORE_MMR_LO": S.CORE_MMR_LO,
                      "MON_MAX_PEEK": S.MON_MAX_PEEK, "MON_MAX_POKE": S.MON_MAX_POKE,
                      "PING_TIMEOUT_MS": round(S.PING_TIMEOUT * 1000), "PING": S.PING, "PEEK": S.PEEK,
                      "POKE": S.POKE, "CALL": S.CALL, "REPLY": S.REPLY, "ERROR": S.ERROR,
                      "OP_ERASE": W.OP_ERASE, "OP_PROGRAM_BUF": W.OP_PROGRAM_BUF, "OP_COPY": W.OP_COPY,
                      "OP_HASH": W.OP_HASH, "OP_SF_WRITE": W.OP_SF_WRITE, "OP_SF_READ": W.OP_SF_READ,
                      "OP_CALL": W.OP_CALL, "OP_NOP": W.OP_NOP, "SECTOR": W.SECTOR, "SOUNDROM_LO": W.SOUNDROM_LO,
                      "REFUSED_KEYS": sorted(W.REFUSED_KEYS), "LAYERS": dict(S.LAYERS),
                      "PIECE_READ": W.PIECE_READ, "READ_TRIES": W.READ_TRIES, "NUM_BANKS": W.NUM_BANKS,
                      "BANK": W.BANK, "WINDOW": W.WINDOW, "DESC": W.DESC, "TOC_AT": R.TOC_AT, "REC": R.REC,
                      "HDR": R.HDR, "SAMPLES": R.SAMPLES, "MULTISAMPLES": R.MULTISAMPLES, "PATTERNS": R.PATTERNS,
                      "SONGS": R.SONGS, "PROGRAMS": dict(R.PROGRAMS),
                      "FW_CODE_V2": W.FW_CODE_V2, "FLASHWRITE_V2_sha256": hashlib.sha256(W.FLASHWRITE_V2).hexdigest(),
                      "FLASHWRITE_V2_len": len(W.FLASHWRITE_V2), "V2_SIG": W.V2_SIG, "OP_NOR_HASH": W.OP_NOR_HASH,
                      "OP_VERSION": W.OP_VERSION, "FF_PAGE_AT": W.FF_PAGE_AT, "NOR_END": W.NOR_END,
                      "PRODUCT_BYTE": S.PRODUCT_BYTE, "GAP": list(W.GAP), "APP_DATA": list(W.APP_DATA),
                      "APP_DATA_MIRROR": list(W.APP_DATA_MIRROR)},
    }
    (HERE / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    print(f"gen_vectors: jtx-remote {SHA[:12]}; wrote {', '.join(files)} and manifest.json")


if __name__ == "__main__":
    t0 = time.monotonic()
    main()
    print(f"gen_vectors: {time.monotonic() - t0:.1f} s")
