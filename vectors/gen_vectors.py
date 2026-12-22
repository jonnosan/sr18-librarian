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
import subprocess
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
JTX = pathlib.Path(os.environ.get("JTX_REMOTE") or (HERE.parent.parent / "jtx-remote")).resolve()
GENERATOR = 1                     # bump when the vector format changes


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


def main() -> None:
    files = {
        "codec.json": codec(),
        "hash16.json": hash16(),
        "monitor.json": [run_case(c) for c in CASES],
        "sim_raw.json": sim_raw(),
        "sr18file.json": sr18file(),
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
                      "REFUSED_KEYS": sorted(W.REFUSED_KEYS), "LAYERS": dict(S.LAYERS)},
    }
    (HERE / "manifest.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    print(f"gen_vectors: jtx-remote {SHA[:12]}; wrote {', '.join(files)} and manifest.json")


if __name__ == "__main__":
    t0 = time.monotonic()
    main()
    print(f"gen_vectors: {time.monotonic() - t0:.1f} s")
