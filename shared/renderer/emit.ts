import { withWorkspace, type IEvent, type IEventArgs } from "envim/shared/common/events";

type Received = "notice" | "local";
type Callback<E> = (...args: IEventArgs<E>) => unknown;

export class WorkspaceEmit {
  constructor(readonly workspaceId: string) {}

  on<E extends IEvent<Received, "workspace">>(event: E, callback: Callback<E>) {
    return Emit.on(withWorkspace(this.workspaceId, event), callback);
  }

  off<E extends IEvent<Received, "workspace">>(event: E, callback: Callback<E>) {
    return Emit.off(withWorkspace(this.workspaceId, event), callback);
  }

  send<A extends unknown[], T>(event: IEvent<"request", "workspace", A, T>, ...args: NoInfer<A>) {
    return Emit.send(withWorkspace(this.workspaceId, event), ...args);
  }

  share<A extends unknown[]>(event: IEvent<Received, "workspace", A>, ...args: NoInfer<A>) {
    return Emit.share(withWorkspace(this.workspaceId, event), ...args);
  }
}

export class Emit {
  private static events: { [k: string]: ((...args: any[]) => unknown)[] } = {};

  static on<E extends IEvent<Received, "global">>(event: E, callback: Callback<E>) {
    if (!Emit.events[event]) {
      window.envimIPC.on(event, (...args: any[]) => Emit.share(event, ...args));
      Emit.events[event] = [];
    }

    Emit.events[event].push(callback);
  }

  static share<A extends unknown[]>(event: IEvent<Received, "global", A>, ...args: NoInfer<A>) {
    (Emit.events[event] || []).forEach(callback => callback(...args));
  }

  // A failed request is shown as a notification and answers undefined.
  static send<A extends unknown[], T>(event: IEvent<"request", "global", A, T>, ...args: NoInfer<A>): Promise<T | undefined> {
    return window.envimIPC.send(event, ...args);
  }

  static off<E extends IEvent<Received, "global">>(event: E, callback: Callback<E>) {
    if (Emit.events[event]) {
      Emit.events[event] = Emit.events[event].filter(stored => callback !== stored);
    }
  }
}
