/**
 * The page's timer worker (see timer.ts): `{id, ms}` starts a timer that posts `id` back when it is due, `{id}`
 * alone cancels it. A dedicated worker's timers are not throttled when the page's tab is hidden, and the message
 * back is not a timer task on the page, so a paced stream keeps its schedule in a background tab.
 */
const timers = new Map<number, ReturnType<typeof setTimeout>>();

self.onmessage = (ev: MessageEvent<{ id: number; ms?: number }>) => {
  const { id, ms } = ev.data;
  if (ms === undefined) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    return;
  }
  timers.set(
    id,
    setTimeout(() => {
      timers.delete(id);
      (self as unknown as Worker).postMessage(id);
    }, ms),
  );
};
