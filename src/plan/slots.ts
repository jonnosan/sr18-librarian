/**
 * Which factory sample each new sample overwrites. A new sample is written over a factory sample in place: same
 * 8-hex name, its record (12-byte header plus PCM) no longer than the slot's. Placement is largest first, into the
 * smallest slot that holds it, preferring a slot in a 128 KB sector already being rewritten (each sector is one
 * erase and write). Port of jtx-remote `songkit/slots.py` (`fit`, `_best_fit`); vectors/bank.json holds it to the
 * Python.
 */
export const MIN_PER_SECTOR: readonly [number, number] = [2, 3]; // minutes a sector, the writer's estimate

export interface Slot {
  id: string;
  length: number;
  sectors: Set<number>;
}

export interface Placed {
  file: string;
  bytes: number;
  id: string;
  length: number;
}

/** Python's stable sorted(key=...). */
function stableSort<T>(xs: T[], key: (x: T) => number): T[] {
  return xs.map((x, i) => [x, i] as const).sort((a, b) => key(a[0]) - key(b[0]) || a[1] - b[1]).map(([x]) => x);
}

/** need: [file, bytes]; slots: the free factory samples. Returns placed, short (no slot big enough), touched sectors. */
export function fit(
  need: [string, number][],
  slots: Slot[],
  keep: Iterable<string> = [],
): { placed: Placed[]; short: [string, number][]; touched: Set<number> } {
  const k = new Set(keep);
  const free = stableSort(slots.filter((s) => !k.has(s.id)), (s) => s.length);
  const placed: Placed[] = [];
  const short: [string, number][] = [];
  const touched = new Set<number>();
  for (const [f, b] of stableSort(need, (x) => -x[1])) {
    let best = -1;
    let bestKey: [number, number] = [0, 0];
    free.forEach((s, i) => {
      if (s.length < b) return;
      let fresh = 0;
      for (const x of s.sectors) if (!touched.has(x)) fresh++;
      if (best < 0 || fresh < bestKey[0] || (fresh === bestKey[0] && s.length < bestKey[1])) {
        best = i;
        bestKey = [fresh, s.length];
      }
    });
    if (best < 0) {
      short.push([f, b]);
      continue;
    }
    const s = free[best] as Slot;
    placed.push({ file: f, bytes: b, id: s.id, length: s.length });
    for (const x of s.sectors) touched.add(x);
    free.splice(best, 1);
  }
  return { placed, short, touched };
}
