import type * as Electron from "electron";

import { browserEvents, pageMessage, onPageMessage } from "envim/shared/common/events";
import type { IPageApi } from "envim/shared/common/pageapi";

interface Call {
  page: Electron.WebContents;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const calls = new Map<number, Call>();
const pages = new WeakSet<Electron.WebContents>();
let nextId = 0;

function finish(id: number, error?: Error, value?: unknown) {
  const call = calls.get(id);
  if (!call) return;

  calls.delete(id);
  clearTimeout(call.timer);
  if (error) call.reject(error);
  else call.resolve(value);
}

function attach(page: Electron.WebContents) {
  const abort = () => {
    for (const [id, call] of calls) {
      if (call.page === page) finish(id, new Error("The page changed before it responded."));
    }
  };

  pages.add(page);
  onPageMessage(page.ipc, browserEvents.page.pageReplied, (_, id, ok, value) => {
    if (calls.get(id)?.page === page) finish(id, ok ? undefined : new Error(String(value)), value);
  });
  page.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) abort();
  });
  page.once("destroyed", abort);
}

export function callPage<K extends keyof IPageApi>(page: Electron.WebContents, method: K, ...args: Parameters<IPageApi[K]>): Promise<Awaited<ReturnType<IPageApi[K]>>> {
  if (page.isDestroyed()) return Promise.reject(new Error("The page is closed."));
  if (!pages.has(page)) attach(page);

  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(id, new Error("The page did not respond.")), 3000);

    calls.set(id, { page, resolve: resolve as (value: unknown) => void, reject, timer });
    page.send(...pageMessage(browserEvents.page.pageCall, id, method, args));
  });
}
