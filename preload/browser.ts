import { ipcRenderer } from "electron";

import { armClick, clickResult, elementHints, placeCaret, scrollDelta, scrollEdge, scrollSize, snapshotScroll } from "./browser/cursor";
import { fillPassword, setPasswordCount, watchPasswordFields } from "./browser/passwords";
import { pick } from "./browser/pick";

const api = { elementHints, placeCaret, snapshotScroll, scrollDelta, scrollEdge, scrollSize, armClick, clickResult, pick, fillPassword, setPasswordCount, watchPasswordFields };

export type PageApi = typeof api;

ipcRenderer.on("envim:page:call", async (_, id: number, method: string, args: unknown[]) => {
  try {
    const handler = api[method as keyof PageApi] as (...args: unknown[]) => unknown;
    ipcRenderer.send("envim:page:reply", id, true, await handler(...args));
  } catch (error) {
    ipcRenderer.send("envim:page:reply", id, false, error instanceof Error ? error.message : String(error));
  }
});
