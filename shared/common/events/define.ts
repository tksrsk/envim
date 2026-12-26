declare const signature: unique symbol;

// request: the renderer asks main, internal: main asks itself, notice: main tells the renderer,
// local: the renderer tells itself, page: a page preload and main, dom: a DOM event, lua: Neovim tells main.
export type IEventKind = "request" | "internal" | "notice" | "local" | "page" | "dom" | "lua";
export type IEventRange = "global" | "workspace";

// An event is its name. The type also carries who may send it, its arguments and its result.
// `Id` is true while the name still needs the id that withId() appends.
export type IEvent<K extends IEventKind = IEventKind, R extends IEventRange = IEventRange, A extends unknown[] = any[], T = any, Id extends boolean = false> =
  string & { readonly [signature]: { kind: K; range: R; args: A; result: T; id: Id } };

export type IEventArgs<E> = E extends IEvent<IEventKind, IEventRange, infer A, any, boolean> ? A : never;
export type IEventResult<E> = E extends IEvent<IEventKind, IEventRange, any[], infer T, boolean> ? T : never;
export type IEventHandler<E> = (...args: IEventArgs<E>) => HandlerResult<IEventResult<E>> | Promise<HandlerResult<IEventResult<E>>>;
type HandlerResult<T> = [T] extends [void] ? unknown : T | undefined | void;

const define = <K extends IEventKind, R extends IEventRange, Id extends boolean = false>() =>
  <A extends unknown[] = [], T = void>(name: string) => name as IEvent<K, R, A, T, Id>;

export const request = define<"request", "global">();
export const requestWithId = define<"request", "global", true>();
export const workspaceRequest = define<"request", "workspace">();
export const workspaceRequestWithId = define<"request", "workspace", true>();
export const internal = define<"internal", "global">();
export const workspaceInternal = define<"internal", "workspace">();
export const notice = define<"notice", "global">();
export const noticeWithId = define<"notice", "global", true>();
export const workspaceNotice = define<"notice", "workspace">();
export const workspaceNoticeWithId = define<"notice", "workspace", true>();
export const local = define<"local", "global">();
export const workspaceLocal = define<"local", "workspace">();
export const page = define<"page", "global">();
export const dom = define<"dom", "global">();
export const lua = define<"lua", "global">();

export function withId<K extends IEventKind, R extends IEventRange, A extends unknown[], T>(event: IEvent<K, R, A, T, true>, id: string | number) {
  return `${event}:${id}` as IEvent<K, R, A, T>;
}

export function withWorkspace<K extends IEventKind, A extends unknown[], T>(workspaceId: string, event: IEvent<K, "workspace", A, T>) {
  return `${workspaceId}:${event}` as IEvent<K, "global", A, T>;
}

// The arguments of ipcRenderer.send() or webContents.send() for a page message.
export function pageMessage<A extends unknown[]>(event: IEvent<"page", "global", A>, ...args: A): [name: string, ...args: A] {
  return [event, ...args];
}

export function onPageMessage<S, A extends unknown[]>(
  source: { on(channel: string, listener: (sender: S, ...args: any[]) => void): unknown },
  event: IEvent<"page", "global", A>, callback: (sender: S, ...args: A) => void,
) {
  source.on(event, callback as (sender: S, ...args: any[]) => void);
}

type LeadingArgs<A extends unknown[]> = Required<A> extends [...infer H, unknown, unknown] ? H : never;
type FormArgs<H extends unknown[]> = H extends [] ? { args?: [] } : { args: H };

// How a form answers: the event gets `args`, then the chosen action and the entered values.
export type IEventReply<E, R extends IEventRange> =
  E extends IEvent<"request", R, infer A, infer T, boolean> ? { event: IEvent<"request", R, A, T>; via: "send" } & FormArgs<LeadingArgs<A>> :
    E extends IEvent<"local", R, infer A, infer T, boolean> ? { event: IEvent<"local", R, A, T>; via: "share" } & FormArgs<LeadingArgs<A>> : never;
