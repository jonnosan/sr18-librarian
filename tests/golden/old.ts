/**
 * The page as it was before version 2, run as it is: its bytes were tried on real units, so they are what the new code is
 * held to. It isn't in this repo any more: OLD_PAGE names a clone of it at 97d90a4 (with its node_modules), and without
 * it these tests are skipped. SR18_UPDATE names Alesis' own ld32-app-1.02.syx, for the flows that need it; its bytes
 * are never part of a test.
 */
import { existsSync, readFileSync } from "node:fs";

export const OLD = process.env.OLD_PAGE && existsSync(`${process.env.OLD_PAGE}/src/ui/App.tsx`) ? process.env.OLD_PAGE : null;
export const UPDATE = process.env.SR18_UPDATE && existsSync(process.env.SR18_UPDATE) ? process.env.SR18_UPDATE : null;
export const updateFile = () => new Uint8Array(readFileSync(UPDATE as string));

/** One of the old page's own modules. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const old = (path: string): Promise<any> => {
  (globalThis as Record<string, unknown>).__PAGE_VERSION__ ??= "old";
  return import(/* @vite-ignore */ `${OLD}/src/${path}`);
};
