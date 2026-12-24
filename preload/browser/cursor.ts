import { ipcRenderer } from "electron";

type Point = { x: number; y: number };

let hintInput: ((prefix: string | null) => Point | null) | undefined;
let findScroll: Map<Element, [number, number]> | undefined;

export function elementHints(cursor: Point & { width: number; height: number } | string | null, zoom: number) {
  if (typeof cursor === "string" || cursor === null) {
    return hintInput?.(cursor) ?? null;
  }
  hintInput?.(null);
  const selector = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
    "[contenteditable]:not([contenteditable=false])", "[tabindex]",
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
  ].join(",");
  const scale = zoom * (window.visualViewport?.scale || 1);
  const maxX = Math.floor((window.visualViewport?.width ?? window.innerWidth) * scale) - cursor.width;
  const maxY = Math.floor((window.visualViewport?.height ?? window.innerHeight) * scale) - cursor.height;
  const elements = Array.from(document.querySelectorAll(selector));

  function points(element: Element) {
    if (element.matches(":disabled") || element.closest('[inert], [aria-disabled="true"]')) return [];
    return Array.from(element.getClientRects()).flatMap(rect => {
      const left = Math.max(0, Math.ceil(rect.left * scale));
      const top = Math.max(0, Math.ceil(rect.top * scale));
      const right = Math.min(maxX, Math.ceil(rect.right * scale) - 1);
      const bottom = Math.min(maxY, Math.ceil(rect.bottom * scale) - 1);
      if (left > right || top > bottom) return [];
      const x = Math.floor((left + right) / 2);
      const y = Math.floor((top + bottom) / 2);
      return document.elementFromPoint(x / scale, y / scale)?.closest(selector) === element ? [{ x, y }] : [];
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
    ipcRenderer.send("envim:page-hints", hints.filter(hint => hint.label.startsWith(prefix))
      .map(({ label, x, y }) => ({ label: label.slice(prefix.length), x, y })));
  }
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  function close() {
    controller.abort();
    ipcRenderer.send("envim:page-hints", []);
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

export async function scrollDelta(zoom: number) {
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

export function scrollEdge(edge: "top" | "bottom") {
  window.scrollTo(0, edge === "top" ? 0 : document.documentElement.scrollHeight);
}
