import { defineConfig, type Plugin } from "vitest/config";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The page's version, for Help and the MIDI log's copy: package.json's version and the commit it was built from.
function pageVersion(): string {
  const v = (JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string }).version;
  let commit = "";
  try {
    commit = execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    /* not a git checkout */
  }
  return commit ? `${v} (${commit})` : v;
}

// The Content-Security-Policy goes into the built page only: the dev server needs a websocket for reloads.
// connect-src 'none': the page never fetches anything once loaded (no analytics, no uploads).
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'none'",
  "font-src 'self'",
  "manifest-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

function csp(): Plugin {
  return {
    name: "csp-meta",
    apply: "build",
    transformIndexHtml: (html) =>
      html.replace("<meta charset=\"utf-8\" />", `<meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

// No framework plugin: JSX goes through Vite's own transform with Preact's automatic runtime.
export default defineConfig({
  base: "/",
  plugins: [csp()],
  define: { __PAGE_VERSION__: JSON.stringify(pageVersion()) },
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  build: {
    target: "es2022",
    sourcemap: false,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    // Preact is bundled: its notice travels with the code (the full licence is public/THIRD-PARTY-NOTICES.txt).
    rolldownOptions: { output: { postBanner: "/*! Bundles Preact (MIT licence, (c) 2015-present Jason Miller): THIRD-PARTY-NOTICES.txt */" } },
  },
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node", setupFiles: ["tests/setup.ts"] },
});
