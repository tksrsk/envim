import * as Electron from "electron";

import { appEvents, navigationEvents, pageMessage, type IEvent } from "envim/shared/common/events";
import type { IOverlayState } from "envim/shared/common/overlay";

const listeners = new Map<string, ((...args: any[]) => void)[]>();

const on = (event: string, callback: (...args: any[]) => void) => {
  const callbacks = listeners.get(event) || [];
  callbacks.push(callback);
  listeners.set(event, callbacks);
  Electron.ipcRenderer.on(event, (_: Electron.IpcRendererEvent, ...args: any[]) => {
    share(event, ...args);
    notify(appEvents.local.ipcTraced, "receive", event, ...args);
  });
};

const share = (event: string, ...args: any[]) => {
  for (const callback of [...(listeners.get(event) || [])]) {
    callback(...args);
  }
};

const notify = <A extends unknown[]>(event: IEvent<"notice" | "local", "global", A>, ...args: NoInfer<A>) => share(event, ...args);

const send = async (event: string, ...args: any[]) => {
  try {
    notify(appEvents.local.ipcTraced, "send", event, ...args);
    return await Electron.ipcRenderer.invoke(event, ...args);
  } catch (e: any) {
    if (e instanceof Error) {
      const detail = e.message.replace(/^Error invoking remote method '[^']+': /, "");
      notify(appEvents.notice.notificationAdded, "", { source: "app", name: event, kind: "error", detail });
    }
  }
};

Electron.contextBridge.exposeInMainWorld("envimIPC", {
  on, send,
  overlay: (patch: Partial<IOverlayState>) => Electron.ipcRenderer.send(...pageMessage(navigationEvents.page.overlayUpdate, patch)),
});
