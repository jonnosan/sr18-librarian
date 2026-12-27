import { defineConfig } from "vitest/config";
import { panel } from "jtx-panel-kit/build/vite.mjs";

const config = panel(import.meta.url) as { server: { fs: { allow: string[] } } };
// the golden tests run the page as it was before version 2 beside this one (tests/golden/old.ts)
if (process.env.OLD_PAGE) config.server.fs.allow.push(process.env.OLD_PAGE);
export default defineConfig(config);
