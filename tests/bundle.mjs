// The simulated SR-18 as one script for tests/browser.py, to put behind a pretend MIDI port: `node tests/bundle.mjs OUT.js`. Its sound ROM differs from
// the Demo unit's in one byte, so the page takes it for a real unit's own.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url)), ENTRY = "\0unit";
const made = await build({
  root, configFile: false, logLevel: "error",
  plugins: [{ name: "unit", enforce: "pre", resolveId: (id) => (id === ENTRY || id.endsWith("sr18-unit.js") ? ENTRY : null), load: (id) => (id === ENTRY ? `import { DemoUnit, demoDump } from ${JSON.stringify(`${root}src/demo.ts`)};
    globalThis.__newUnit = () => { const u = new DemoUnit(); u.sim.writeNor(0x9fff0, [0x12]); return u; }; globalThis.__dump = demoDump;` : null) }],
  build: { write: false, target: "es2022", minify: false, lib: { entry: "sr18-unit.js", formats: ["iife"], name: "__unit" } },
});
const code = (Array.isArray(made) ? made : [made]).flatMap((m) => m.output).filter((o) => o.type === "chunk").map((o) => o.code).join("\n");
writeFileSync(process.argv[2], `((Worker) => {\n${code}\n})(undefined);`); // no worker: the page's policy refuses one that isn't the page's
