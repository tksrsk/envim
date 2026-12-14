import { ipcRenderer } from "electron";

import { elementHints, placeCaret, scrollDelta, scrollEdge, snapshotScroll } from "./browser/cursor";
import { fillPassword, setPasswordCount, watchPasswordFields } from "./browser/passwords";
import { pick } from "./browser/pick";
import { paintSelection } from "./browser/selection";

const api = { elementHints, placeCaret, snapshotScroll, scrollDelta, scrollEdge, pick, paintSelection, fillPassword, setPasswordCount, watchPasswordFields };

export type PageApi = typeof api;

ipcRenderer.on("envim:page:call", async (_, id: number, method: string, args: unknown[]) => {
  try {
    const handler = api[method as keyof PageApi] as (...args: unknown[]) => unknown;
    ipcRenderer.send("envim:page:reply", id, true, await handler(...args));
  } catch (error) {
    ipcRenderer.send("envim:page:reply", id, false, error instanceof Error ? error.message : String(error));
  }
});
