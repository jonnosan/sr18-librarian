"""The long jobs of this page in Chrome, with the browser's own files, storage and locks: `npm run test:browser [-- --shots FOLDER] [--only NAME,...]`.
What every page must have is walked by `npm run walk`.

A simulated SR-18 stands behind a pretend MIDI port, so the page takes it for a real one. No real MIDI port is ever reached: requestMIDIAccess is
replaced in every page that is opened here. What its flash holds is carried over a load of the page, as a real unit keeps it.

With OLD_PAGE (a clone of version 1.0.0 that was built) its page is served at / and this one at /next/, and they share a backup. With SR18_UPDATE
(your own ld32-app-1.02.syx) V2.07 is installed, broken off and put right, at a real unit's pace: some minutes.
"""
import functools
import http.server
import math
import os
import pathlib
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time

from playwright.sync_api import Error, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
args = sys.argv[1:]
take = lambda name: args[args.index(name) + 1] if name in args else ""  # noqa: E731
SHOTS, ONLY = take("--shots"), [x for x in take("--only").split(",") if x]
OLD, UPDATE = os.environ.get("OLD_PAGE", ""), os.environ.get("SR18_UPDATE", "")
fails = []

# the port: what the page sends goes to the simulated unit, and its answers come back
PORT = """(() => {
  const ears = new Set(), changed = new Set(); let there = true;
  const port = (id, type, more) => ({ id, name: 'SR-18', type, state: 'connected', connection: 'closed', open: async () => {}, close: async () => {}, addEventListener() {}, removeEventListener() {}, ...more });
  const inp = port('i', 'input', { addEventListener: (_, f) => ears.add(f), removeEventListener: (_, f) => ears.delete(f) });
  const M = window.__midi = { sent: 0, unit: null };
  const wake = () => { if (M.unit) return M.unit; M.unit = window.__newUnit(); M.unit.listen((m) => { const data = Uint8Array.from(m); if (there) ears.forEach((f) => f({ data })); }); return M.unit; };
  const out = port('o', 'output', { send: (m) => { M.sent++; if (there) wake().send(Uint8Array.from(m)); } });
  const map = (p) => ({ forEach: (f) => there && f(p), get: (id) => (there && id === p.id ? p : undefined), values: () => (there ? [p] : []).values(), get size() { return there ? 1 : 0; } });
  M.wake = wake;
  M.plug = (on) => { there = on; inp.state = out.state = on ? 'connected' : 'disconnected'; changed.forEach((f) => f({})); };
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => ({ sysexEnabled: true, inputs: map(inp), outputs: map(out), addEventListener: (_, f) => changed.add(f), removeEventListener: (_, f) => changed.delete(f) }) });
  for (const way of ['usb', 'hid']) Object.defineProperty(navigator, way, { configurable: true, value: undefined });
  delete window.showSaveFilePicker; delete window.showDirectoryPicker;
})()"""


def check(ok, what):
    print("ok  " if ok else "FAIL", what, flush=True)
    if not ok:
        fails.append(what)
    return ok


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


class Hand:
    """One page, and what is done in it."""

    def __init__(self, context, url, name):
        self.p, self.name = context.new_page(), name
        self.p.on("pageerror", lambda e: check(False, f"{name}: {e}"))
        self.p.on("console", lambda m: m.type == "error" and check(False, f"{name}: console: {m.text}"))
        self.p.goto(url)

    def until(self, js, what, s=60.0):
        end = time.time() + s
        while time.time() < end:
            try:
                if self.p.evaluate(js):
                    return check(True, f"{self.name}: {what}")
            except Error:  # on its way to another address
                pass
            self.p.wait_for_timeout(60)
        said = self.p.evaluate("document.querySelector('main')?.innerText.slice(0, 700)")
        return check(False, f"{self.name}: {what}. The page says: {said!r}")

    def says(self, sel, words, s=60.0):
        return self.until(f"(document.querySelector({sel!r})?.innerText ?? '').includes({words!r})", f"{sel} says {words!r}", s)

    def click(self, sel):
        self.p.click(sel)

    def tab(self, name):
        self.p.click(f"#tab-{name}")

    def give(self, sel, *files):
        self.p.set_input_files(sel, [{"name": n, "mimeType": "application/octet-stream", "buffer": b} for n, b in files])

    def shot(self, name):
        if not SHOTS:
            return
        pathlib.Path(SHOTS).mkdir(parents=True, exist_ok=True)
        for size, w, h in (("wide", 1280, 800), ("phone", 390, 780)):
            self.p.set_viewport_size({"width": w, "height": h})
            self.p.wait_for_timeout(150)
            wide = self.p.evaluate("document.documentElement.scrollWidth - innerWidth")
            check(wide <= 0, f"{self.name}: {name} at {w}: nothing sticks out sideways ({wide})")
            self.p.screenshot(path=pathlib.Path(SHOTS) / f"{size}-{name}.png", full_page=True)
        self.p.set_viewport_size({"width": 1280, "height": 800})

    def connect(self):
        self.tab("start")
        self.click("#mine")
        self.until("!!document.querySelector('header .dot.on')", "the unit answers")


def wav(freq, frames, rate=22050):
    pcm = b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * freq * i / rate))) for i in range(frames))
    return b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, rate, 2 * rate, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm


# the unit's flash, over a load of the page: a real one keeps it
KEEP = "(async () => { const n = __midi.unit.sim.nor.read(0, 0x2000000); const d = await navigator.storage.getDirectory(); const f = await (await d.getFileHandle('test-unit-flash', { create: true })).createWritable(); await f.write(n); await f.close(); })()"
BACK = "(async () => { const d = await navigator.storage.getDirectory(); const n = new Uint8Array(await (await (await d.getFileHandle('test-unit-flash')).getFile()).arrayBuffer()); const u = __midi.wake(); u.sim.writeNor(0, n); u.powerCycle(); })()"
SOUNDS = "(async () => [...new Uint8Array(await crypto.subtle.digest('SHA-256', __midi.wake().sim.nor.read(0x80000, 0x1F80000)))].join())()"


def long_jobs(context, url):
    h = Hand(context, url, "a unit")
    h.p.evaluate("__midi.wake()")
    first = h.p.evaluate(SOUNDS)
    # ---- the backup: begun, the cable pulled, gone on with, the page loaded again, gone on with, checked
    h.connect()
    h.tab("backup")
    h.click("#backup-start")
    got = "Number((document.querySelector('#backup-state')?.innerText.match(/([\\d.]+) of 32 MB/) ?? [])[1])"
    h.until(f"{got} >= 2", "the backup runs", 180)
    h.shot("backup-runs")
    h.tab("sounds")
    h.says("#job", "being backed up")
    check(h.p.locator("#strip-play").is_disabled(), "the keys wait meanwhile")
    h.p.evaluate("__midi.plug(false)")
    h.tab("backup")
    h.says("#backup-end", "start again to carry on")
    h.shot("backup-broken")
    h.p.evaluate("__midi.plug(true)")
    h.until("!!document.querySelector('#backup-start:not(:disabled)')", "the port is back, and the page waits for its owner")
    before = h.p.evaluate(got)
    h.click("#backup-start")
    h.until(f"{got} >= {before} + 1", "it goes on where it was", 180)
    h.p.evaluate(KEEP)
    h.p.on("dialog", lambda d: d.accept())
    h.p.reload()
    h.p.evaluate(BACK)
    h.connect()
    h.tab("backup")
    h.until(f"{got} >= {before} + 1", "after a load of the page it is all there")
    h.click("#backup-start")
    h.says("#backup-whole", "Whole and checked", 900)
    h.shot("backup-whole")
    # ---- own samples: planned, written, heard by the unit, taken back
    h.tab("drumsets")
    h.give("#add-wavs", ("a_440.wav", wav(440, 4000)), ("b_880.wav", wav(880, 3000)), ("c_1200.wav", wav(1200, 5000)))
    h.says("#plan-sum", "3 samples")
    h.shot("drumset-plan")
    h.p.check("#skip-mine")
    h.click("#look")
    h.says("#ready", "V2.07, stopped", 60)
    h.p.check("#alone")
    h.p.fill("#erase-word", "ERASE")
    h.click("#write")
    h.until("!!document.querySelector('.writing progress')", "it writes")
    h.shot("drumset-writes")
    h.says("#written", "Done", 600)
    h.shot("drumset-written")
    check(h.p.evaluate(SOUNDS) != first, "the unit's sounds were changed")
    h.p.evaluate("__midi.unit.powerCycle()")
    h.p.wait_for_timeout(4000)
    h.tab("backup")
    h.click("#factory-compare")
    h.until("!!document.querySelector('#factory-differ')", "the comparison finds them", 600)
    h.shot("factory-differ")
    h.p.check("#factory-alone")
    h.click("#factory-back")
    h.says("#factory-end", "put back", 600)
    check(h.p.evaluate(SOUNDS) == first, "the unit's sounds are the factory ones again, byte for byte")
    # ---- the patterns: saved, written back
    h.click("#save-mine")
    h.p.wait_for_timeout(300)
    h.p.evaluate("__midi.unit.sim.sendOutMidi(__dump())")
    h.says("#captured", "kept in this browser")
    h.p.check("#mine-captured")
    h.p.check("#mine-replace")
    h.p.check("#mine-alone")
    h.click("#mine-write")
    h.says("#mine-end", "Written and read back", 300)
    check(h.p.evaluate("(__midi.unit.powerCycle(), __midi.unit.sim.userFiles().size)") > 0, "the unit takes them up")
    h.shot("mine-written")
    h.p.wait_for_timeout(4000)
    # ---- one sector: broken off, and put right
    h.p.evaluate("__midi.unit.sim.writeNor(0x480000, new Uint8Array(0x20000).fill(0xff))")
    whole = h.p.evaluate(SOUNDS)  # what the backup has there: nothing but FF
    h.p.evaluate("__midi.unit.sim.writeNor(0x480000, new Uint8Array(0x20000).fill(0))")
    h.tab("firmware")
    h.click("#sector-build")
    h.says("#sector-built", "is made")
    h.click("#sector-begin")
    h.p.evaluate("__midi.unit.powerCycle('REC')")
    h.click("#send")
    h.until("Number(/^(\\d+) of \\d+ blocks/.exec(document.querySelector('#send-state')?.innerText ?? '')?.[1] ?? 0) > 200", "a third of it is out", 90)
    h.shot("recovery-sends")
    h.p.evaluate("__midi.plug(false)")
    h.until("!!document.querySelector('#sector-failed')", "the cable pulled: it says so", 30)
    n = h.p.evaluate("__midi.sent")
    h.p.evaluate("__midi.plug(true)")
    h.p.reload()  # and the page is loaded again
    h.p.evaluate(BACK)
    h.p.evaluate("__midi.unit.sim.writeNor(0x480000, new Uint8Array(0x20000).fill(0))")
    h.says("#recovery-broke", "Switch the unit off")
    h.tab("start")
    h.click("#mine")
    h.p.wait_for_timeout(4000)
    check(h.p.evaluate("__midi.sent") == 0 and n > 100, "nothing is sent until its owner says that it was off")
    h.shot("recovery-broke")
    h.click("#recovery-was-off")
    h.tab("firmware")
    h.click("#sector-build")
    h.says("#sector-built", "is made")
    h.click("#sector-begin")
    h.p.evaluate("__midi.unit.powerCycle('REC')")
    h.click("#send")
    h.says("#send-state", "was sent", 240)
    h.p.evaluate("__midi.unit.powerCycle()")
    h.click("#sector-end")
    h.until("!!document.querySelector('header .dot.on')", "the unit answers again", 90)
    check(h.p.evaluate(SOUNDS) == whole, "the sector is the backup's")
    h.p.close()


def firmware(context, url):
    h = Hand(context, url, "an install")
    data = pathlib.Path(UPDATE).read_bytes()
    h.p.evaluate("(__midi.wake().become(true), 0)")
    h.click("#mine")
    h.says("#trouble", "asked three times", 30)
    h.tab("firmware")
    step = lambda: h.click("#next")  # noqa: E731
    h.p.check("#way-on"); step()  # noqa: E702
    h.p.check("#risk"); step()  # noqa: E702
    h.p.check("#own"); step()  # noqa: E702
    h.give("#maker", ("ld32-app-1.02.syx", data))
    h.says("#fw-said", "the right file")
    step()
    h.p.evaluate("__midi.unit.powerCycle('REC')")
    h.click("#fw-find")
    step()
    h.click("#send")
    count = "Number((document.querySelector('#send-state')?.innerText ?? '').split(' ')[0].replace(',', ''))"
    h.until(f"{count} > 500", "it is under way", 200)
    h.shot("install-sends")
    h.p.evaluate("__midi.plug(false)")
    h.until("!!document.querySelector('#fw-failed')", "the cable pulled: it says so", 30)
    h.shot("install-broken")
    h.p.evaluate("__midi.plug(true)")
    n = h.p.evaluate("__midi.sent")
    h.click("#fw-again")
    h.until("!!document.querySelector('#must-go')", "first the unit has to be switched off")
    h.p.wait_for_timeout(4000)
    check(h.p.evaluate("__midi.sent") == n, "nothing is sent meanwhile")
    h.p.evaluate("__midi.unit.powerCycle('REC')")
    h.click("#fw-was-off")
    h.click("#fw-find")
    step()
    h.click("#send")
    h.says("#send-state", "All of it was sent", 400)
    step()
    h.p.evaluate("__midi.unit.powerCycle()")
    h.click("#fw-connect")
    h.says("#landed", "Every byte of V2.07", 90)
    h.shot("install-done")
    check("V2.07" in h.p.inner_text("#status"), "the top of the page says V2.07")
    h.p.close()


# a ROM backup as either page keeps it; `fill`: another unit's
SEED = """async ([label, fill, banks]) => { const u = window.__newUnit(), n = u.sim.nor.read(0, 0x2000000); const r = await navigator.storage.getDirectory(); const d = await (await r.getDirectoryHandle('sr18-rom', { create: true })).getDirectoryHandle(label, { create: true });
const put = async (name, b) => { const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(b); await w.close(); }; let t = '';
for (let b = 0; b < 32; b++) { const x = n.slice(b * 0x100000, (b + 1) * 0x100000), name = `bank_${String(b).padStart(2, '0')}.bin`; if (fill) x[0x90000] = fill; if (b < banks) await put(name, x); t += [...new Uint8Array(await crypto.subtle.digest('SHA-256', x))].map((v) => v.toString(16).padStart(2, '0')).join('') + '  ' + name + '\\n'; }
await put('SHA256SUMS', t); }"""
HAS = "(async () => { const o = {}; const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('sr18-rom'); for await (const [l, d] of r.entries()) { o[l] = {}; for await (const [n, f] of d.entries()) { const x = await f.getFile(); o[l][n] = [x.size, new Uint8Array(await x.slice(0x90000, 0x90001).arrayBuffer())[0]]; } } return o; })()"


def backups(context, url):
    """One backup in another's place, in the browser's own files: with no room for it, cut off, and as it should be."""
    h = Hand(context, url, "the files")
    h.p.on("dialog", lambda d: d.accept())
    h.p.evaluate(SEED, ["My SR-18", 0, 32])
    h.p.evaluate(SEED, ["Other", 0x77, 32])
    h.p.reload()
    h.tab("backup")
    h.p.fill("#unit-name", "Other")
    h.p.press("#unit-name", "Tab")
    h.says("#backup-whole", "Whole and checked")
    with h.p.expect_download() as got:
        h.click("#backup-tar")
    tar = got.value.path()
    h.p.fill("#unit-name", "My SR-18")
    h.p.press("#unit-name", "Tab")
    h.says("#backup-whole", "Whole and checked")
    h.click("#backup-files > summary")
    h.p.wait_for_selector("#import-files", state="attached")
    check(h.p.evaluate("document.querySelector('#import-files').webkitdirectory") is True, "a browser without a folder window of its own is asked for a folder")
    before = h.p.evaluate(HAS)["My SR-18"]
    cdp = context.new_cdp_session(h.p)
    origin = h.p.evaluate("location.origin")
    used = h.p.evaluate("navigator.storage.estimate().then((e) => e.usage)")
    cdp.send("Storage.overrideQuotaForOrigin", {"origin": origin, "quotaSize": used + (12 << 20)})
    h.p.set_input_files("#import-tar", tar)
    h.says("#backup-said", "no room left")
    check(h.p.evaluate(HAS)["My SR-18"] == before, "no room: the backup that was there is as it was, and nothing is left of the other")
    h.says("#backup-whole", "Whole and checked")
    h.shot("backup-no-room")
    cdp.send("Storage.overrideQuotaForOrigin", {"origin": origin})
    # cut off in the middle, by loading the page again
    h.p.set_input_files("#import-tar", tar)
    h.until("[...document.querySelectorAll('#rom-backup .busy')].some((x) => /[6-8]\\d%/.test(x.textContent))", "it is being copied", 30)
    h.p.reload()
    h.says("#backup-whole", "Whole and checked")
    now = h.p.evaluate(HAS)["My SR-18"]
    check(set(now) == set(before) and len({v[1] == 0x77 for k, v in now.items() if k.endswith(".bin")}) == 1, "cut off: one of the two, whole, and nothing beside it")
    h.click("#backup-files > summary")
    h.p.set_input_files("#import-tar", tar)
    h.says("#backup-said", "Imported")
    h.says("#backup-whole", "Whole and checked")
    check(all(v == [0x100000, 0x77] for k, v in h.p.evaluate(HAS)["My SR-18"].items() if k.endswith(".bin")), "brought in: every bank is the new one's")
    # what version 1's import leaves when it is cut off
    h.p.evaluate(SEED, ["Half", 0x77, 12])
    h.p.reload()
    h.p.fill("#unit-name", "Half")
    h.p.press("#unit-name", "Tab")
    h.says("#backup-torn", "doesn't go on with it")
    h.shot("backup-torn")
    h.click("#backup-files > summary")
    h.click("#backup-remove")
    h.click("#answer-yes")
    h.says("#backup-said", "Deleted")
    check("Half" not in h.p.evaluate(HAS), "deleted")
    h.p.close()


def both(context, base):
    """A backup that version 1 began, gone on with by this page, and taken for whole by version 1."""
    a = Hand(context, base, "version 1")
    a.p.click("text=Try the demo unit")
    a.p.wait_for_selector("text=SR-18 on V2.07")
    a.p.click("nav >> text=Backup & restore")
    a.p.click("text=Start the backup")
    a.until("/[4-9]\\.\\d \\/ 32 MB/.test(document.body.textContent)", "it backs up")
    b = Hand(context, base + "next/", "this page")
    b.click("#demo")
    b.until("!!document.querySelector('header .dot.on')", "the demo unit answers")
    b.tab("backup")
    b.click("#backup-start")
    b.says("#backup-end", "Another tab", 30)
    a.p.get_by_role("button", name="Pause", exact=True).click()
    a.p.wait_for_selector("text=Paused. Resume")
    a.p.close()
    b.p.reload()
    b.tab("start")
    b.click("#demo")
    b.tab("backup")
    b.until("Number((document.querySelector('#backup-state')?.innerText.match(/([\\d.]+) of 32 MB/) ?? [])[1]) >= 4", "what version 1 read is here")
    b.click("#backup-start")
    b.says("#backup-whole", "Whole and checked", 240)
    b.tab("sounds")
    b.click("#sounds-open")
    b.says("#list-samples", "Samples 14")
    b.shot("sounds")
    b.tab("panel")
    b.shot("panel")
    b.p.close()
    c = Hand(context, base, "version 1 again")
    c.p.click("text=Try the demo unit")
    c.p.wait_for_selector("text=SR-18 on V2.07")
    c.p.click("nav >> text=Backup & restore")
    c.until("document.body.textContent.includes('Backup complete and verified')", "it takes this page's backup for whole")
    c.p.close()


def main():
    made = pathlib.Path(tempfile.mkdtemp())
    old = pathlib.Path(OLD) / "dist"
    with_old = bool(OLD) and (old / "index.html").is_file()
    if with_old:
        shutil.copytree(old, made / "site")
    shutil.copytree(ROOT / "dist", made / "site" / "next")
    subprocess.run(["node", str(ROOT / "tests/bundle.mjs"), str(made / "unit.js")], check=True, cwd=ROOT)
    unit = (made / "unit.js").read_text()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=made / "site"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/"
    jobs = [("jobs", lambda c: long_jobs(c, base + "next/"))]
    jobs += [("backups", lambda c: backups(c, base + "next/"))]
    jobs += [("install", lambda c: firmware(c, base + "next/"))] if UPDATE else []
    jobs += [("both", lambda c: both(c, base))] if with_old else []
    print(f"skipped: {', '.join(n for n, on in (('the install (SR18_UPDATE)', UPDATE), ('beside version 1 (OLD_PAGE)', with_old)) if not on) or 'nothing'}")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        for name, fn in jobs:
            if ONLY and name not in ONLY:
                continue
            print(name, flush=True)
            context = browser.new_context(viewport={"width": 1280, "height": 800})
            context.set_default_timeout(15000)
            context.add_init_script(unit)
            context.add_init_script(PORT)
            t = time.time()
            try:
                fn(context)
            except Error as e:
                check(False, f"{name} stopped: {' '.join(str(e).splitlines()[:4])}")
                for p in context.pages:
                    if SHOTS:
                        p.screenshot(path=pathlib.Path(SHOTS) / "stopped.png", full_page=True)
            print(f"{name}: {time.time() - t:.0f} s", flush=True)
            context.close()
        browser.close()
    shutil.rmtree(made)
    print("browser: ok" if not fails else f"browser: {len(fails)} FAILED")
    sys.exit(1 if fails else 0)


main()
