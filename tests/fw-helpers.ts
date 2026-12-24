/**
 * The Firmware tab's two steps before a send lights: step 0 (here skipped, as an owner with nothing to keep) and the
 * risks box (ticked). Done as a user would, then the page is given time to draw it.
 */
export async function acceptRisks(root: HTMLElement): Promise<void> {
  const main = (root.querySelector("main") ?? root) as HTMLElement;
  const end = Date.now() + 5000;
  const box = () => main.querySelector("input[aria-label=\"I've read what can go wrong\"]") as HTMLInputElement | null;
  while (!box()) {
    if (Date.now() > end) throw new Error(`no risks box; page says: ${root.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  const skip = [...main.querySelectorAll("button")].find((b) => b.textContent === "Skip: nothing to keep");
  if (skip) {
    skip.click();
    await new Promise((r) => setTimeout(r, 20));
  }
  if (!box()!.checked) box()!.click();
  await new Promise((r) => setTimeout(r, 20));
}
