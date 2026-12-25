/** The nearest element that can still scroll along the axis in the direction of sign. */
export function findScrollable(element: Element | null | undefined, axis: "x" | "y", sign: number) {
  for (let el = element; el; el = el.parentElement) {
    const [offset, size, client] = axis === "x" ? [el.scrollLeft, el.scrollWidth, el.clientWidth] : [el.scrollTop, el.scrollHeight, el.clientHeight];
    if (size <= client || (sign < 0 ? offset <= 0 : offset >= size - client - 0.5)) continue;
    const style = el.ownerDocument.defaultView!.getComputedStyle(el);
    if (/auto|scroll/.test(axis === "x" ? style.overflowX : style.overflowY)) return el;
  }
  return null;
}
