/** Every test starts on the start screen: the URL hash (the page's tab) left by one test is cleared before the next. */
import { beforeEach } from "vitest";

beforeEach(() => {
  if (typeof location !== "undefined" && typeof history !== "undefined" && location.hash) {
    history.replaceState(null, "", location.pathname + location.search);
  }
});
