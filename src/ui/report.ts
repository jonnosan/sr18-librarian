/** Report a bug: a new issue on GitHub in a new tab, with what we always ask for filled in. The owner sees all of it there before anything is sent. */
const ISSUES = "https://github.com/jonnosan/sr18-librarian/issues/new";

export function reportUrl(page: string, firmware: string, browser = globalThis.navigator?.userAgent ?? "unknown"): string {
  const body = [
    "**What happened:**", "", "",
    "**What I expected:**", "", "",
    "**What I did, step by step:**", "", "",
    "**MIDI log** (on the page: the MIDI log tab, copy it there, paste it here):", "", "",
    "---", `Page: ${page}`, `Firmware: ${firmware}`, `Browser: ${browser}`,
  ].join("\n");
  return `${ISSUES}?body=${encodeURIComponent(body)}`;
}
