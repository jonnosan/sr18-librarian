/** Shared by the M4 writer tests: the bank ROM as a dump, the sim, transcripts and their kinds, as the vectors make them. */
import { createHash } from "node:crypto";
import { SR18 } from "../src/core/monitor";
import { FLASH_BANK_LATCH, FLASH_WINDOW, FLASH_BANK_BYTES } from "../src/core/monitor";
import { CALL, PEEK, POKE, fromV7, parse, toHex } from "../src/core/wire";
import { buildRom, type RomSpec } from "../src/rom/buildrom";
import { DumpReader, MemoryStore } from "../src/rom/dumpstore";
import { SimSR18, NOR_BYTES, type SimOptions } from "../src/sim/sim";
import { BUF, FLASHWRITE, FLASHWRITE_V2, FW_CODE, FW_CODE_V2, FW_PARAMS, STAGE, STUBS, type Stub } from "../src/write/stub";
import type { UploadSet } from "../src/write/install";
import { readTsv } from "../src/plan/bank";
import { fromHex } from "../src/core/wire";
import { driver, vector } from "./helpers";

export const stubOf = (name: string): Stub => STUBS[name as "v1" | "v2"];

export function sha(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}

export function digest(tr: [string, Uint8Array][]): string {
  const h = createHash("sha256");
  for (const [w, m] of tr) h.update(`${w} ${toHex(m)}\n`);
  return h.digest("hex");
}

/** SHA-256 of the sim's whole 32 MB NOR, as sim.nor_sha256() gives it. */
export function norSha(sim: SimSR18, n = NOR_BYTES): string {
  const h = createHash("sha256");
  for (let o = 0; o < n; o += FLASH_BANK_BYTES) h.update(sim.nor.read(o, Math.min(FLASH_BANK_BYTES, n - o)));
  return h.digest("hex");
}

export function kinds2(tr: [string, Uint8Array][]): [string, number][] {
  const out: [string, number][] = [];
  for (const [way, m] of tr) {
    if (way !== "in") continue;
    const p = parse(m);
    let k: string;
    if (p === null) k = `midi ${toHex(m.subarray(0, 1))}`;
    else {
      const a = p.op === PEEK || p.op === POKE || p.op === CALL ? fromV7(p.payload.slice(0, 5)) : 0;
      if (p.op === PEEK) {
        k = a >= FLASH_WINDOW && a < FLASH_WINDOW + FLASH_BANK_BYTES ? "peek-nor" : a >= BUF && a < BUF + STAGE ? "peek-buf" : `peek 0x${a.toString(16)}`;
      } else if (p.op === POKE) {
        if (a === FLASH_BANK_LATCH) k = "latch";
        else if (a === FW_PARAMS) k = "params";
        else if (a >= FW_CODE && a < FW_CODE + FLASHWRITE.length) k = "load";
        else if (a >= FW_CODE_V2 && a < FW_CODE_V2 + FLASHWRITE_V2.length) k = "load2";
        else if (a >= BUF && a < BUF + STAGE) k = "poke-buf";
        else k = `poke 0x${a.toString(16)}`;
      } else if (p.op === CALL) k = a === FW_CODE ? "call" : a === FW_CODE_V2 ? "call2" : `call 0x${a.toString(16)}`;
      else k = `op ${p.op}`;
    }
    const last = out[out.length - 1];
    if (last && last[0] === k) last[1]++;
    else out.push([k, 1]);
  }
  return out;
}

export function transcriptOf(sim: SimSR18, at: number) {
  const tr = sim.transcript.slice(at) as [string, Uint8Array][];
  return { digest: digest(tr), frames: tr.length, kinds: kinds2(tr), head: tr.slice(0, 24).map(([w, m]) => [w, toHex(m)]) };
}

/** The log lines without their timings ("(7 s)"): the sim's clock is the same, but the Python rounds ties to even. */
export const untimed = (lines: string[]) => lines.map((l) => l.replace(/\(\d+ s\)/g, "(t)").replace(/in \d+ s\./, "in t s."));

export const bankVectors = () => vector("bank.json");

export function bankRom(): Uint8Array {
  return buildRom(bankVectors().rom as RomSpec);
}

export async function bankDump(img = bankRom()): Promise<DumpReader> {
  return DumpReader.open(MemoryStore.from("dump", { "bank_00.bin": img }));
}

export function unit(nor: Uint8Array | null, opts: SimOptions = {}, replyMs = 200) {
  const sim = new SimSR18({ record: true, ...opts });
  if (nor) sim.writeNor(0, nor);
  const d = driver(sim, { now: () => sim.clock.t * 1000, replyTimeoutMs: replyMs });
  return { sim, d };
}

/** A bank case's build folder as an upload set, from the vectors alone (slots.tsv, keymaps_nor.tsv, the WAVs). */
export function buildOf(name: string): UploadSet {
  const v = bankVectors();
  const c = v.cases.find((x: any) => x.name === name);
  const wavs = new Map<string, Uint8Array>();
  const slots = readTsv(c.files["slots.tsv"]);
  for (const r of slots) {
    const src = c.pads[r.pad as string] as string;
    const [set, file] = src.split("/") as [string, string];
    wavs.set(r.file as string, fromHex(v.wav_sets[set][file]));
  }
  return { label: `out_${name}`, slotsTsv: c.files["slots.tsv"], keymapsTsv: c.files["keymaps_nor.tsv"], file: (n) => wavs.get(n) };
}

export { NOR_BYTES };
