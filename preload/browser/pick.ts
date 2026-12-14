let highlight: Element | null = null;
let current: Element | undefined;
let style: HTMLStyleElement | undefined;

export function pick(point: { x: number; y: number } | null, token?: string, clearStyle = false) {
  const hit = point && document.elementFromPoint(point.x, point.y);
  let target = hit instanceof Element && hit !== document.body && hit !== document.documentElement ? hit : null;
  while (target?.parentElement && !(target instanceof HTMLElement)) {
    target = target.parentElement;
  }
  if (target === document.body || target === document.documentElement) target = hit;
  if (highlight !== target) {
    highlight?.removeAttribute("data-envim-picking");
    target?.setAttribute("data-envim-picking", "");
    highlight = target;
  }
  if (target && !style?.isConnected) {
    style = document.createElement("style");
    style.textContent = [
      "[data-envim-pick-current]{outline:2px solid #9968cc!important}",
      "[data-envim-picking]:not([data-envim-pick-current]){outline:2px dotted #9968cc!important}",
    ].join(" ");
    document.documentElement.append(style);
  }
  if (clearStyle) {
    current?.removeAttribute("data-envim-pick-current");
    current = undefined;
    style?.remove();
    style = undefined;
  }
  if (!target || !token) return false;
  current?.removeAttribute("data-envim-pick-current");
  target.setAttribute("data-envim-pick-current", "");
  current = target;
  target.setAttribute("data-envim-picked", [target.getAttribute("data-envim-picked"), token].filter(Boolean).join(" "));
  return true;
}
