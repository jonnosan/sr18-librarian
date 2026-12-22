import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));

export function vector<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(HERE, "..", "vectors", name), "utf8")) as T;
}

/** The generator's deterministic test bytes. */
export function pattern(spec: { n: number; mul: number; add: number }): Uint8Array {
  const out = new Uint8Array(spec.n);
  for (let i = 0; i < spec.n; i++) out[i] = (i * spec.mul + spec.add) & 0xff;
  return out;
}
