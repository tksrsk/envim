import * as Electron from "electron";

import { withWorkspace, type IEvent, type IEventArgs, type IEventHandler } from "envim/shared/common/events";
import { AppWindow } from "envim/shared/main/window";

type Received = "request" | "internal";

export class WorkspaceEmit {
  private readonly disposed = Promise.withResolvers<undefined>();

  constructor(private readonly workspace: string) {}

  send<A extends unknown[]>(event: IEvent<"notice", "workspace", A>, ...args: NoInfer<A>) {
    return Emit.send(withWorkspace(this.workspace, event), ...args);
  }

  update<A extends unknown[]>(event: IEvent<"notice", "workspace", A>, async: boolean, ...args: NoInfer<A>) {
    return Emit.update(withWorkspace(this.workspace, event), async, ...args);
  }

  on<E extends IEvent<Received, "workspace">>(event: E, callback: IEventHandler<E>) {
    return Emit.on(withWorkspace(this.workspace, event), (...args) => {
      const result = callback(...args as IEventArgs<E>);

      return result instanceof Promise ? Promise.race([result, this.disposed.promise]) : result;
    });
  }

  off(event: IEvent<Received, "workspace">) {
    return Emit.off(withWorkspace(this.workspace, event));
  }

  share<A extends unknown[], T>(event: IEvent<Received, "workspace", A, T>, ...args: NoInfer<A>) {
    return Emit.share(withWorkspace(this.workspace, event), ...args);
  }

  dispose() {
    this.disposed.resolve(undefined);
    Emit.offByPrefix(this.workspace);
  }
}

export class Emit {
  private static events: { [k: string]: ((...args: any[]) => unknown)[] } = {};
  private static cache: { [k: string ]: { json: string; timer: number; } } = {};

  static on<E extends IEvent<Received, "global">>(event: E, callback: IEventHandler<E>) {
    if (!Emit.events[event]) {
      Electron.ipcMain.handle(event, (_: Electron.IpcMainInvokeEvent, ...args: any[]) => Emit.share(event, ...args));
      Emit.events[event] = [];
    }

    Emit.events[event].push(callback as (...args: any[]) => unknown);
  }

  static async share<A extends unknown[], T>(event: IEvent<Received, "global", A, T>, ...args: NoInfer<A>): Promise<T | undefined> {
    return Emit.events[event]
      .map(callback => callback(...args))
      .find(result => result) as T | undefined;
  }

  static send<A extends unknown[]>(event: IEvent<"notice", "global", A>, ...args: NoInfer<A>) {
    AppWindow.win?.webContents.send(event, ...args);
  }

  static update<A extends unknown[]>(event: IEvent<"notice", "global", A>, async: boolean, ...args: NoInfer<A>) {
    const json = JSON.stringify(args);
    const cache = Emit.cache[event] || { json: "", timer: 0 };

    if (cache.json !== json) {
      cache.json = json;
      cache.timer || Emit.send(event, ...args);

      if (async && cache.timer === 0) {
        cache.timer = +setTimeout(() => {
          cache.timer = 0;
          cache.json === json || Emit.send(event, ...JSON.parse(cache.json));
        }, 200);
      }

      Emit.cache[event] = cache;
    }
  }

  static off(event: string) {
    Emit.events[event] = [];

    if (Emit.cache[event]) {
      clearTimeout(Emit.cache[event].timer);
      delete(Emit.cache[event]);
    }
  }

  static offByPrefix(prefix: string) {
    [...Object.keys(Emit.events), ...Object.keys(Emit.cache)].forEach(event => {
      event.startsWith(`${prefix}:`) && Emit.off(event);
    });
  }
}
