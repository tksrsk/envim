const keyPath = "M7,14A2,2 0 0,1 5,12A2,2 0 0,1 7,10A2,2 0 0,1 9,12A2,2 0 0,1 7,14M12.65,10C11.83,7.67 9.61,6 7,6A6,6 0 0,0 1,12A6,6 0 0,0 7,18C9.61,18 11.83,16.33 12.65,14H17V18H21V14H23V10H12.65Z";
const size = 24;

let mark: { host: HTMLDivElement; button: HTMLButtonElement } | undefined;
let target: HTMLInputElement | undefined;
let listeners: AbortController | undefined;

function create() {
  const host = document.createElement("div");
  const button = document.createElement("button");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");

  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `all:initial;position:fixed;z-index:2147483647;width:${size}px;height:${size}px`;
  button.type = "button";
  button.title = "Choose a saved password";
  button.style.cssText = `all:initial;box-sizing:border-box;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;` +
    "border-radius:4px;background:#25262b;color:#4dabf7;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.3)";
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "currentColor");
  path.setAttribute("d", keyPath);
  svg.append(path);
  button.append(svg);
  button.addEventListener("mouseenter", () => { button.style.background = "#2c2e33"; });
  button.addEventListener("mouseleave", () => { button.style.background = "#25262b"; });
  button.addEventListener("mousedown", event => event.preventDefault());
  host.attachShadow({ mode: "closed" }).append(button);

  return { host, button };
}

function place() {
  if (!mark || !target?.isConnected) return hideMark();

  const rect = target.getBoundingClientRect();
  mark.host.style.left = `${rect.right - size - 5}px`;
  mark.host.style.top = `${rect.top + (rect.height - size) / 2}px`;
}

export function showMark(input: HTMLInputElement, onClick: (input: HTMLInputElement) => void) {
  const shown = target === input && !!mark?.host.isConnected;

  hideMark();
  mark ??= create();
  target = input;
  listeners = new AbortController();
  mark.button.addEventListener("click", () => onClick(input), { signal: listeners.signal });
  window.addEventListener("scroll", place, { capture: true, passive: true, signal: listeners.signal });
  window.addEventListener("resize", place, { signal: listeners.signal });
  place();
  document.documentElement.append(mark.host);
  if (!shown) mark.button.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 150, easing: "ease-out" });
}

export function hideMark() {
  listeners?.abort();
  listeners = undefined;
  target = undefined;
  mark?.host.remove();
}
