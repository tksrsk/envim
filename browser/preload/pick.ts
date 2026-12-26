import { ipcRenderer } from "electron";
import { browserEvents, pageMessage } from "envim/shared/common/events";
import type { IOverlayRect, IPickRects } from "envim/shared/common/overlay";

type Point = { x: number; y: number };
let current: Element | undefined;
let frame = 0;

function at(point: Point | null) {
  const hit = point && document.elementFromPoint(point.x, point.y);
  let target = hit instanceof Element && hit !== document.body && hit !== document.documentElement ? hit : null;
  while (target?.parentElement && !(target instanceof HTMLElement)) {
    target = target.parentElement;
  }
  if (target === document.body || target === document.documentElement) target = hit;
  return target;
}

function rect(element?: Element | null): IOverlayRect | null {
  if (!element?.isConnected) return null;
  const { x, y, width, height } = element.getBoundingClientRect();
  return width && height ? { x, y, width, height } : null;
}

function track(point: Point | null, target: Element | null) {
  let previous = "";
  function draw() {
    if (current && !current.isConnected) current = undefined;
    const bounds: IPickRects = { hover: target === current ? null : rect(target), selected: rect(current) };
    const key = JSON.stringify(bounds);
    if (key !== previous) ipcRenderer.send(...pageMessage(browserEvents.page.pickChanged, bounds));
    previous = key;
    frame = point || current ? requestAnimationFrame(() => {
      target = at(point);
      draw();
    }) : 0;
  }
  draw();
}

export function pick(point: Point | null, token?: string, action: "preview" | "confirm" | "clear" | "hide" = "preview") {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  if (action === "hide") return false;
  if (action === "clear") current = undefined;
  const target = at(point);
  if (target && token) {
    current = target;
    target.setAttribute("data-envim-picked", [target.getAttribute("data-envim-picked"), token].filter(Boolean).join(" "));
  }
  track(token ? null : point, token ? null : target);
  return !!(target && token);
}
