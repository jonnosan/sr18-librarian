# /// script
# requires-python = ">=3.9"
# dependencies = []
# ///
"""Parity vectors for the TypeScript port, made by running jtx-remote's own Python.

The TypeScript in src/ must produce exactly the bytes jtx-remote does. This script imports `jtxremote` from a
checkout (env JTX_REMOTE, default ../jtx-remote next to this repo), runs the codec, `hash16`, and the real `SR18`
driver against the real wire-level simulator (`jtxremote.devices.sr18_sim`), and writes what came back as JSON
into vectors/. vectors/manifest.json records the jtx-remote commit the vectors came from; CI checks that commit out,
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
import os
import pathlib
import shutil
import struct
import subprocess
import sys
import tempfile
import time

HERE = pathlib.Path(__file__).resolve().parent
JTX = pathlib.Path(os.environ.get("JTX_REMOTE") or (HERE.parent.parent / "jtx-remote")).resolve()
GENERATOR = 2                     # bump when the vector format changes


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
from jtxremote.devices import sr18_cli as C      # noqa: E402
from jtxremote.devices import sr18_download as D  # noqa: E402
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
        [0xF0, 0x7D, 0x01, 0x02, 0x03, 0x04, 0x05, 0xF7],
    ]
    return {
        "v7": [{"value": v, "n": n, "out": S.v7(v, n)} for v, n in v7_cases],
        "from_v7": [{"in": c, "out": S.from_v7(c)} for c in from_v7_cases],
        "nibbles": [{"in": hx(c), "out": S.nibbles(c)} for c in nib_cases],
        "from_nibbles": [{"in": c, "out": hx(S.from_nibbles(c))} for c in from_nib_cases],
        "frame": [{"op": op, "payload": list(pl), "out": S.frame(op, pl)} for op, pl in frame_cases],
        "parse": [{"in": c, "out": (lambda p: None if p is None else [p[0], list(p[1])])(S.parse(c))}
                  for c in parse_cases],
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
              refuse=sim_opts.get("refuse"), ping_payload=sim_opts.get("ping_payload"))
    sim = VectorSim(**kw)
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
    ]
    out = []
    for name, opts, msgs in cases:
        sim = VectorSim(os=opts.get("os", "V2.07"), strict=opts.get("strict", True), thru=opts.get("thru", False),
                        duplicate=opts.get("duplicate", False), record=True)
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
            said = []
            try:
                C._safety_copy(None if where is None else str(where), "install", said.append)
                entry["safety"] = {"exit": None, "out": said}
            except SystemExit as e:
                entry["safety"] = {"exit": str(e).replace(str(tmp), "DIR"), "out": said}
            sums.append(entry)
        return {"reader": {"files": READER_FILES, "reads": reads, "no_banks": no_banks}, "sums": sums}
    finally:
        shutil.rmtree(tmp)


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
                      "SONGS": R.SONGS, "PROGRAMS": dict(R.PROGRAMS)},
    }
    (HERE / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    print(f"gen_vectors: jtx-remote {SHA[:12]}; wrote {', '.join(files)} and manifest.json")


if __name__ == "__main__":
    t0 = time.monotonic()
    main()
    print(f"gen_vectors: {time.monotonic() - t0:.1f} s")
