import { ipcRenderer } from "electron";
import { navigationEvents, pageMessage } from "envim/shared/common/events";
import { isEditable } from "envim/navigation/common/normalkeys";
import { findScrollable } from "envim/navigation/common/scroll";

type Point = { x: number; y: number };

let hintInput: ((prefix: string | null) => Point | null) | undefined;
let findScroll: Map<Element, [number, number]> | undefined;
let clicked: Promise<boolean> | undefined;

export function elementHints(request: string | true | null, zoom: number) {
  if (request !== true) return hintInput?.(request) ?? null;
  hintInput?.(null);
  const selector = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
    "[contenteditable]:not([contenteditable=false])", "[tabindex]",
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
  ].join(",");
  const scale = zoom * (window.visualViewport?.scale || 1);
  const maxX = Math.floor((window.visualViewport?.width ?? window.innerWidth) * scale);
  const maxY = Math.floor((window.visualViewport?.height ?? window.innerHeight) * scale);
  const elements = Array.from(document.querySelectorAll(selector));

  function hitTarget(x: number, y: number) {
    let hit = document.elementFromPoint(x, y)?.closest(selector);
    while (hit && !hit.getClientRects().length) hit = hit.parentElement?.closest(selector);
    return hit;
  }

  function points(element: Element) {
    if (element.matches(":disabled") || element.closest('[inert], [aria-disabled="true"]')) return [];
    return Array.from(element.getClientRects()).flatMap(rect => {
      const left = Math.max(0, Math.ceil(rect.left * scale));
      const top = Math.max(0, Math.ceil(rect.top * scale));
      const right = Math.min(maxX, Math.ceil(rect.right * scale)) - 1;
      const bottom = Math.min(maxY, Math.ceil(rect.bottom * scale)) - 1;
      if (left > right || top > bottom) return [];
      const x = Math.floor((left + right) / 2);
      const y = Math.floor((top + bottom) / 2);
      return hitTarget(x / scale, y / scale) === element ? [{ x, y }] : [];
    });
  }

  const candidates = elements.flatMap(element => {
    const [point] = points(element);
    return point ? [{ element, ...point }] : [];
  });
  const alphabet = "asdfghjklqwertyuiopzxcvbnm";
  const positions = new Set<string>();
  const targets = candidates.filter(({ x, y }) => {
    const key = x + "," + y;
    if (positions.has(key)) return false;
    positions.add(key);
    return true;
  }).slice(0, alphabet.length ** 2);
  if (!targets.length) return [];

  const hints = targets.map((point, index) => {
    const label = "s" + (targets.length <= alphabet.length ? alphabet[index]
      : alphabet[Math.floor(index / alphabet.length)] + alphabet[index % alphabet.length]);
    return { ...point, label };
  });
  function draw(prefix: string) {
    ipcRenderer.send(...pageMessage(navigationEvents.page.pageHintChanged, hints.filter(hint => hint.label.startsWith(prefix))
      .map(({ label, x, y }) => ({ label: label.slice(prefix.length), x, y }))));
  }
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  function close() {
    controller.abort();
    ipcRenderer.send(...pageMessage(navigationEvents.page.pageHintChanged, []));
    hintInput = undefined;
  }
  window.addEventListener("scroll", close, options);
  window.addEventListener("resize", close, options);
  window.visualViewport?.addEventListener("scroll", close, options);
  window.visualViewport?.addEventListener("resize", close, options);
  hintInput = prefix => {
    const target = hints.find(hint => hint.label === prefix);
    if (prefix && !target && hints.some(hint => hint.label.startsWith(prefix))) {
      draw(prefix);
      return null;
    }
    close();
    if (target && points(target.element).some(point => point.x === target.x && point.y === target.y)) {
      return { x: target.x, y: target.y };
    }
    return null;
  };
  draw("");
  return hints.map(hint => hint.label);
}

export function placeCaret(cursor: Point, zoom: number) {
  const scale = zoom * (window.visualViewport?.scale || 1);
  const range = document.caretRangeFromPoint(cursor.x / scale, cursor.y / scale);
  if (range) getSelection()?.collapse(range.startContainer, range.startOffset);
  else getSelection()?.removeAllRanges();
}

export function snapshotScroll() {
  findScroll = new Map([...document.querySelectorAll("*")]
    .filter(element => element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
    .map(element => [element, [element.scrollLeft, element.scrollTop]]));
}

export async function scrolledSince(zoom: number) {
  const snapshot = findScroll;
  findScroll = undefined;
  const measure = () => [...snapshot ?? []].reduce((sum, [element, [left, top]]) =>
    ({ x: sum.x + element.scrollLeft - left, y: sum.y + element.scrollTop - top }), { x: 0, y: 0 });
  let delta = measure();
  for (let frame = 0; snapshot && frame < 60; frame++) {
    await new Promise(requestAnimationFrame);
    const next = measure();
    if (frame > 0 && next.x === delta.x && next.y === delta.y) break;
    delta = next;
  }
  const scale = zoom * (window.visualViewport?.scale || 1);
  return { x: delta.x * scale, y: delta.y * scale };
}

function scrollTarget(point: Point, zoom: number, sign: number) {
  const scale = zoom * (window.visualViewport?.scale || 1);
  return findScrollable(document.elementFromPoint(point.x / scale, point.y / scale), "y", sign);
}

export function scrollSize(point: Point, direction: "u" | "d", zoom: number) {
  const element = scrollTarget(point, zoom, direction === "u" ? -1 : 1);
  return (element?.clientHeight || window.innerHeight) * zoom * (window.visualViewport?.scale || 1);
}

export function scrollEdge(edge: "top" | "bottom", point: Point, zoom: number) {
  const element = scrollTarget(point, zoom, edge === "top" ? -1 : 1);
  const top = edge === "top" ? 0 : (element ?? document.documentElement).scrollHeight;
  (element ?? window).scrollTo({ top, behavior: "smooth" });
}

export function armClick() {
  clicked = new Promise(resolve => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("mouseup", done, true);
      requestAnimationFrame(() => {
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        resolve(isEditable(active));
      });
    };
    window.addEventListener("mouseup", done, true);
    const timer = setTimeout(done, 300);
  });
}

export function clickResult() {
  return clicked ?? false;
}
