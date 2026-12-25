# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Builds SR-18 firmware V2.07 from its source and from Alesis' own 1.02 update file. Sends nothing to a drum machine.

    python3 firmware/build.py ld32-app-1.02.syx OUT.syx

ld32-app-1.02.syx is Alesis' file: get it from them or from the Internet Archive (INSTALL.md says where), it is not here. Needs
binutils for the Blackfin processor (bfin-elf-as, -ld, -objcopy); set BFIN to the folder they are in if it is not on the PATH.
The result is, byte for byte, what the page makes; the last line says so.
"""
import hashlib
import os
import pathlib
import struct
import subprocess
import sys
import tempfile

SOURCE = pathlib.Path(__file__).resolve().parent / "monitor.S"
STOCK = "01ab6ea6a5001d3afa3959c51eccc6de570aaa6baa3f1110c3422dc606197429"
OURS = "34f7b0349015a55680b8173fa92b26cb1d0a11cc14e4abb371537890addddb0a"

# offsets in the application's image: the update file's blocks, unpacked and laid end to end
HOOK = 0x0D3B2                                  # where a SysEx message of ours is told from Alesis'
PARSER = 0x13A8A                                # the MIDI parser: which commands it lets in
MONITOR = 0x3E338                               # texts of failed checks, which nobody sees: our code goes over 512 bytes of them
VERSION = 0x42AF4
# the same places in the processor's memory, when it runs
HOOK_RUNS, MONITOR_RUNS = 0x0000D39E, 0x004255E4

HEADER = bytes([0x00, 0x00, 0x0E, 0x2D, 0x03])  # after F0: Alesis, and the update format
TRAILER = 11                                    # after a block's image bytes: address (4), 5 zeros, 05, XOR of all before it


def assemble():
    tool = lambda name: str(pathlib.Path(os.environ["BFIN"]) / f"bfin-elf-{name}") if os.environ.get("BFIN") else f"bfin-elf-{name}"
    with tempfile.TemporaryDirectory() as d:
        obj, elf, raw = (str(pathlib.Path(d) / n) for n in ("monitor.o", "monitor.elf", "monitor.bin"))
        subprocess.run([tool("as"), "-o", obj, str(SOURCE)], check=True)
        # the code runs at any address; this one is only for the linker
        subprocess.run([tool("ld"), "-Ttext=0x00380000", "-e", "_tramp", "-o", elf, obj], check=True)
        subprocess.run([tool("objcopy"), "-O", "binary", elf, raw], check=True)
        return pathlib.Path(raw).read_bytes()


def jump(at, to):
    """JUMP.L from one address to another, as the Blackfin wants it."""
    half = (to - at) >> 1 & 0xFFFFFF
    return struct.pack("<HH", 0xE200 | half >> 16, half & 0xFFFF)


def unpack(message):
    """An update message -> its block: 7 bits a byte, highest first."""
    acc = bits = 0
    out = bytearray()
    for b in message[1 + len(HEADER):-1]:
        acc, bits = (acc << 7 | b) & 0x7FFF, bits + 7
        if bits >= 8:
            bits -= 8
            out.append(acc >> bits & 0xFF)
    return out


def pack(block):
    acc = bits = 0
    out = bytearray(b"\xf0" + HEADER)
    for b in block:
        acc, bits = (acc << 8 | b) & 0x7FFF, bits + 8
        while bits >= 7:
            bits -= 7
            out.append(acc >> bits & 0x7F)
    if bits:
        out.append(acc << (7 - bits) & 0x7F)
    return bytes(out + b"\xf7")


def build(stock):
    if hashlib.sha256(stock).hexdigest() != STOCK:
        raise SystemExit("this is not Alesis' ld32-app-1.02.syx")
    monitor = assemble()
    if len(monitor) > 512:
        raise SystemExit(f"the monitor is {len(monitor)} bytes: there is room for 512")
    changes = {
        HOOK: jump(HOOK_RUNS, MONITOR_RUNS),
        PARSER: bytes.fromhex("4060"),          # R0 = 8 (X), was 6: the parser takes command 08, ours
        MONITOR: monitor,
        VERSION: b"V2.07",
    }
    messages = [m + b"\xf7" for m in stock.split(b"\xf7") if m]
    out, start = b"", 0
    for message in messages:
        block = unpack(message)
        was, room = bytes(block), len(block) - TRAILER
        for at, new in changes.items():
            for i, b in enumerate(new):
                if start <= at + i < start + room:
                    block[at + i - start] = b
        start += room
        if block != was:
            block[-1] = 0
            for b in block[:-1]:
                block[-1] ^= b
            message = pack(block)
        out += message
    return out


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    source, target = map(pathlib.Path, sys.argv[1:])
    if target.exists():
        raise SystemExit(f"{target} is there already")
    update = build(source.read_bytes())
    target.write_bytes(update)
    same = hashlib.sha256(update).hexdigest() == OURS
    print(f"{target}: {len(update)} bytes, SHA-256 {hashlib.sha256(update).hexdigest()}")
    print("the same, byte for byte, as the page makes" if same else "NOT what the page makes: your own build, never tried on an SR-18")


if __name__ == "__main__":
    main()
