// Runs in the page's isolated world. Keep all DOM dependencies inside this function.
export function adjacentElementPoint(
  cursor: { x: number; y: number; width: number; height: number },
  zoom: number,
  forward: boolean,
): { x: number; y: number } | null {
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
  if (!forward) elements.reverse();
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

  if (currentIndex >= 0) {
    for (const element of [...elements.slice(currentIndex + 1), ...elements.slice(0, currentIndex + 1)]) {
      const [point] = points(element);
      if (point) return { x: point.x, y: point.y };
    }
    return null;
  }

  function nearest(origin: { x: number; y: number }) {
    let found: { x: number; y: number; vertical: number; horizontal: number } | undefined;
    for (const { x, y, top, bottom } of elements.flatMap(points)) {
      // Prefer elements on the origin's row, then the nearest row in the direction of travel.
      const rowOffset = origin.y < top ? top - origin.y : Math.min(0, bottom - origin.y);
      const offset = rowOffset || x - origin.x;
      if (forward ? offset <= 0 : offset >= 0) continue;
      const vertical = Math.abs(rowOffset);
      const horizontal = Math.abs(x - origin.x);
      if (!found || vertical < found.vertical || (vertical === found.vertical && horizontal < found.horizontal)) {
        found = { x, y, vertical, horizontal };
      }
    }
    return found && { x: found.x, y: found.y };
  }

  return nearest(cursor) ?? nearest(forward ? { x: -1, y: -1 } : { x: maxX + 1, y: maxY + 1 }) ?? null;
}

export function placeCaret(cursor: { x: number; y: number }, zoom: number) {
  const scale = zoom * (window.visualViewport?.scale || 1);
  const range = document.caretRangeFromPoint(cursor.x / scale, cursor.y / scale);
  if (range) getSelection()?.collapse(range.startContainer, range.startOffset);
  else getSelection()?.removeAllRanges();
}
