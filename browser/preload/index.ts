import { ipcRenderer } from "electron";

import { browserEvents, pageMessage, onPageMessage } from "envim/shared/common/events";
import type { IPageApi } from "envim/shared/common/pageapi";
import { armClick, clickResult, elementHints, placeCaret, scrolledSince, scrollEdge, scrollSize, snapshotScroll } from "envim/navigation/preload/cursor";
import { postApp, showApp } from "envim/browser/preload/appframe";
import { fillPassword, setPasswordCount, watchPasswordFields } from "envim/browser/preload/passwords";
import { pick } from "envim/browser/preload/pick";

const api: IPageApi = { elementHints, placeCaret, snapshotScroll, scrolledSince, scrollEdge, scrollSize, armClick, clickResult, pick, fillPassword, setPasswordCount, watchPasswordFields, showApp, postApp };

onPageMessage(ipcRenderer, browserEvents.page.pageCall, async (_, id, method, args) => {
  try {
    const handler = api[method] as (...args: unknown[]) => unknown;
    ipcRenderer.send(...pageMessage(browserEvents.page.pageReplied, id, true, await handler(...args)));
  } catch (error) {
    ipcRenderer.send(...pageMessage(browserEvents.page.pageReplied, id, false, error instanceof Error ? error.message : String(error)));
  }
});
