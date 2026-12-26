import type { IEvent } from "envim/shared/common/events";

export function dispatchDomEvent<A extends unknown[]>(target: EventTarget, event: IEvent<"dom", "global", A>, ...detail: NoInfer<A>) {
  target.dispatchEvent(detail.length ? new window.CustomEvent(event, { detail: detail[0] }) : new Event(event));
}

// Returns the function that stops listening.
export function onDomEvent<A extends unknown[]>(target: EventTarget, event: IEvent<"dom", "global", A>, callback: (...detail: A) => void) {
  const listener = (event: Event) => callback(...[(event as CustomEvent).detail] as unknown as A);

  target.addEventListener(event, listener);
  return () => target.removeEventListener(event, listener);
}
