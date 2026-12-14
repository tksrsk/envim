import type * as Electron from "electron";

import type { PageApi } from "../../preload/browser";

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
  page.ipc.on("envim:page:reply", (_, id: number, ok: boolean, value: unknown) => {
    if (calls.get(id)?.page === page) finish(id, ok ? undefined : new Error(String(value)), value);
  });
  page.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) abort();
  });
  page.once("destroyed", abort);
}

export function callPage<K extends keyof PageApi>(page: Electron.WebContents, method: K, ...args: Parameters<PageApi[K]>): Promise<Awaited<ReturnType<PageApi[K]>>> {
  if (page.isDestroyed()) return Promise.reject(new Error("The page is closed."));
  if (!pages.has(page)) attach(page);

  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(id, new Error("The page did not respond.")), 3000);

    calls.set(id, { page, resolve: resolve as (value: unknown) => void, reject, timer });
    page.send("envim:page:call", id, method, args);
  });
}
