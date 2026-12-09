// Runs in the page's isolated world. Keep all DOM dependencies inside this function.
export function elementHints(
  cursor: { x: number; y: number; width: number; height: number } | string | null,
  zoom: number,
) {
  type Point = { x: number; y: number };
  type Session = { input: (prefix: string | null) => Point | null };
  const state = globalThis as typeof globalThis & { envimElementHints?: Session };
  if (typeof cursor === "string" || cursor === null) {
    return state.envimElementHints?.input(cursor) ?? null;
  }
  state.envimElementHints?.input(null);
  const selector = [
    "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
    "[contenteditable]:not([contenteditable=false])", "[tabindex]",
    '[role="button"]', '[role="link"]', '[role="checkbox"]', '[role="radio"]', '[role="switch"]',
  ].join(",");
  const scale = zoom * (window.visualViewport?.scale || 1);
  const maxX = Math.floor((window.visualViewport?.width ?? window.innerWidth) * scale) - cursor.width;
  const maxY = Math.floor((window.visualViewport?.height ?? window.innerHeight) * scale) - cursor.height;
  const current = document.elementFromPoint(cursor.x / scale, cursor.y / scale)?.closest(selector);
  const elements = Array.from(document.querySelectorAll(selector));
  const currentIndex = current ? elements.indexOf(current) : -1;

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
      return document.elementFromPoint(x / scale, y / scale)?.closest(selector) === element ? [{ x, y, top, bottom }] : [];
    });
  }

  const ordered = currentIndex < 0 ? elements : [
    ...elements.slice(currentIndex + 1), ...elements.slice(0, currentIndex),
  ];
  let candidates = ordered.flatMap(element => {
    const [point] = points(element);
    return point ? [{ element, ...point }] : [];
  });
  if (currentIndex < 0) {
    function distance(point: { x: number; top: number; bottom: number }, origin: Point) {
      const row = origin.y < point.top ? point.top - origin.y : Math.min(0, point.bottom - origin.y);
      const column = point.x - origin.x;
      return { inDirection: (row || column) > 0,
        vertical: Math.abs(row), horizontal: Math.abs(column) };
    }
    const edge = { x: -1, y: -1 };
    const ranked = candidates.map(point => {
      const distanceFromCursor = distance(point, cursor);
      return {
        point, wrapped: !distanceFromCursor.inDirection,
        offset: distanceFromCursor.inDirection ? distanceFromCursor : distance(point, edge),
      };
    });
    ranked.sort((a, b) => Number(a.wrapped) - Number(b.wrapped) ||
      a.offset.vertical - b.offset.vertical || a.offset.horizontal - b.offset.horizontal);
    candidates = ranked.map(({ point }) => point);
  }

  const alphabet = "asdfghjklqertyuiopzxcvnm";
  const positions = new Set<string>();
  const targets = candidates.filter(({ x, y }) => {
    const key = x + "," + y;
    if (positions.has(key)) return false;
    positions.add(key);
    return true;
  }).slice(0, alphabet.length ** 2);
  if (!targets.length) return [];

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const root = host.attachShadow({ mode: "closed" });
  const hints = targets.map((point, index) => {
    const label = targets.length <= alphabet.length ? alphabet[index]
      : alphabet[Math.floor(index / alphabet.length)] + alphabet[index % alphabet.length];
    const marker = document.createElement("span");
    marker.textContent = label;
    marker.style.cssText = "position:absolute;font:bold 12px/16px monospace;color:#211900;" +
      "background:#ffdf60;border:1px solid #704d00;border-radius:3px;padding:0 3px;white-space:nowrap";
    marker.style.left = "clamp(0px, " + point.x / scale + "px, calc(100% - 24px))";
    marker.style.top = "clamp(0px, " + point.y / scale + "px, calc(100% - 18px))";
    root.append(marker);
    return { ...point, label, marker };
  });
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  function close() {
    controller.abort();
    host.remove();
    delete state.envimElementHints;
  }
  window.addEventListener("scroll", close, options);
  window.addEventListener("resize", close, options);
  window.visualViewport?.addEventListener("scroll", close, options);
  window.visualViewport?.addEventListener("resize", close, options);
  state.envimElementHints = {
    input(prefix) {
      const target = hints.find(hint => hint.label === prefix);
      if (prefix && !target && host.isConnected && hints.some(hint => hint.label.startsWith(prefix))) {
        for (const hint of hints) hint.marker.hidden = !hint.label.startsWith(prefix);
        return null;
      }
      const connected = host.isConnected;
      close();
      if (target && connected && points(target.element).some(point => point.x === target.x && point.y === target.y)) {
        return { x: target.x, y: target.y };
      }
      return null;
    },
  };
  document.documentElement.append(host);
  return hints.map(hint => hint.label);
}

export function placeCaret(cursor: { x: number; y: number }, zoom: number) {
  const scale = zoom * (window.visualViewport?.scale || 1);
  const range = document.caretRangeFromPoint(cursor.x / scale, cursor.y / scale);
  if (range) getSelection()?.collapse(range.startContainer, range.startOffset);
  else getSelection()?.removeAllRanges();
}

export function snapshotScroll() {
  const state = globalThis as typeof globalThis & { envimFindScroll?: Map<Element, [number, number]> };
  state.envimFindScroll = new Map([...document.querySelectorAll("*")]
    .filter(element => element.scrollHeight > element.clientHeight || element.scrollWidth > element.clientWidth)
    .map(element => [element, [element.scrollLeft, element.scrollTop]]));
}

export async function scrollDelta(zoom: number) {
  const state = globalThis as typeof globalThis & { envimFindScroll?: Map<Element, [number, number]> };
  const snapshot = state.envimFindScroll;
  delete state.envimFindScroll;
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
