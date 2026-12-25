import { normalShortcut, scrollDelta } from "common/normalKeys";

const alphabet = "asdfghjklqwertyuiopzxcvbnm";
const selector = [
  "[data-window-hint]", "[data-hint-menu]", "[data-menu-item]", ".workspace-tab", "button", "a[href]",
  "input:not([type=hidden]):not([readonly])", "textarea", "select", '[role="button"]', '[role="tab"]',
].join(",");

const windowHints = new WeakMap<HTMLElement, () => void>();

export function registerWindowHint(element: HTMLElement, input: { current: HTMLInputElement | null }, select: () => Promise<number>) {
  const activate = async () => {
    const previous = document.activeElement;
    const selected = await select();
    if (selected && windowHints.get(element) === activate && document.activeElement === previous) {
      input.current?.focus({ preventScroll: true });
    }
  };
  windowHints.set(element, activate);
  element.dataset.windowHint = "";
  return () => {
    windowHints.delete(element);
    delete element.dataset.windowHint;
  };
}

function point(element: HTMLElement) {
  if (!element.isConnected || element.closest(":disabled,[inert],[data-disabled],[aria-disabled=true],.envim-input")) return;
  const rect = element.getBoundingClientRect();
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) return;
  let left = Math.max(0, rect.left), right = Math.min(window.innerWidth, rect.right);
  let top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom);
  if (element.closest(".acp-message")) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const style = window.getComputedStyle(parent);
      if (!/auto|scroll|hidden|clip/.test(style.overflow)) continue;
      const bounds = parent.getBoundingClientRect();
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
    if (left >= right || top >= bottom) return;
  }
  const x = (left + right) / 2;
  const y = (top + bottom) / 2;
  if (!rect.width || !rect.height) return;
  if (!element.contains(document.elementFromPoint(x, y))) {
    if (!windowHints.has(element)) return;
    for (const dx of [0.15, 0.85]) {
      for (const dy of [0.15, 0.85]) {
        const px = left + (right - left) * dx, py = top + (bottom - top) * dy;
        if (element.contains(document.elementFromPoint(px, py))) return { x: px, y: py };
      }
    }
    return;
  }
  return { x, y };
}

function activeDialog() {
  return [...document.querySelectorAll("[data-envim-dialog]")].at(-1)?.closest<HTMLElement>('[role="dialog"]');
}

function dropdowns() {
  return [...document.querySelectorAll<HTMLElement>("[data-menu-dropdown]")].filter(el => el.getClientRects().length);
}

type Point = { x: number; y: number };

export interface PageHints {
  open: () => Promise<string[] | null>;
  input: (prefix: string | null) => Promise<Point | null>;
  click: (point: Point) => void;
}

function targets(scope: HTMLElement, includePage: boolean) {
  const available = new Set(alphabet);
  if (includePage) available.delete("s");
  const candidates = new Set(scope.querySelectorAll<HTMLElement>(selector));
  for (const el of scope.querySelectorAll<HTMLElement>(".acp-message, .acp-message :is(.mantine-Accordion-content, pre > code, table)")) {
    if (el.matches(".acp-message") || ((el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth) &&
      /auto|scroll/.test(window.getComputedStyle(el).overflow))) candidates.add(el);
  }
  const occupied = new Set<string>();
  const items = [...candidates].flatMap(element => {
    if (element.parentElement?.closest("[data-hint-menu]")) return [];
    const position = point(element);
    if (!position) return [];
    if (element.closest(".acp-message")) {
      const pointKey = Math.round(position.x) + "," + Math.round(position.y);
      if (occupied.has(pointKey)) return [];
      occupied.add(pointKey);
    }
    const key = element.dataset.hintKey ?? (windowHints.has(element) || element.closest(".acp-message") ? undefined
      : element.querySelector<HTMLElement>("[data-hint-key]")?.dataset.hintKey);
    return [{ element, ...position, label: key && available.delete(key) ? key : "" }];
  });
  const keys = [...available];
  const count = items.filter(item => !item.label).length;
  let capacity = keys.length;
  while (capacity && capacity < count) capacity *= alphabet.length;
  let index = 0;
  for (const item of items) {
    if (item.label) continue;
    let step = capacity / keys.length;
    item.label = keys[Math.floor(index / step)];
    while (step > 1) {
      step /= alphabet.length;
      item.label += alphabet[Math.floor(index / step) % alphabet.length];
    }
    index++;
  }
  return items;
}

interface Host {
  enterNormal?: () => void;
  isNormal?: () => boolean;
  click?: (point: Point) => Promise<void>;
}

export function installUiHints({ enterNormal, isNormal, click = async () => {} }: Host = {}) {
  let active = false;

  let items: ReturnType<typeof targets> = [];
  let prefix = "";
  let frame = 0;
  let scope: HTMLElement = document.body;

  let page: PageHints | undefined;
  let labels: string[] = [];
  let revision = 0;

  function closePage() {
    revision++;
    if (page) void page.input(null).catch(() => {});
    page = undefined;
    labels = [];
  }

  function openPage() {
    const detail: { page?: PageHints } = {};
    document.dispatchEvent(new window.CustomEvent("envim:ui-hints", { detail }));
    page = detail.page;
    const id = ++revision;
    void page?.open().then(result => {
      if (revision === id) labels = result ?? [];
    }).catch(() => { if (revision === id) closePage(); });
  }

  function filterPage(value: string) {
    if (!page) return;
    const current = page;
    const id = ++revision;
    const selected = labels.includes(value);
    void current.input(value).then(point => {
      if (id !== revision || !selected) return;
      stop();
      if (point) {
        enterNormal?.();
        current.click(point);
      }
    }).catch(() => { if (revision === id) stop(); });
  }

  function draw() {
    window.envimIPC.overlay({ hints: items.filter(item => item.label.startsWith(prefix))
      .map(({ label, x, y }) => ({ x, y, label: label.slice(prefix.length) })) });
  }

  function stop() {
    closePage();
    cancelAnimationFrame(frame);
    if (active) window.envimIPC.overlay({ hints: [] });
    active = false;
    items = [];
    prefix = "";
  }

  function refresh(previous?: HTMLElement, wait = 250) {
    closePage();
    cancelAnimationFrame(frame);
    prefix = "";
    items = [];
    draw();
    let initialized = false;
    const until = performance.now() + wait;
    function update() {
      const dialog = activeDialog();
      const next = dropdowns().filter(menu => !dialog || dialog.contains(menu)).at(-1) ?? dialog ?? document.body;
      if (next !== previous) {
        scope = next;
        if (!initialized) {
          if (scope === document.body) openPage();
          initialized = true;
        }
        const visible = targets(scope, !!page);
        const stable = visible.length && visible.length === items.length && visible.every((item, i) =>
          item.element === items[i].element && item.x === items[i].x && item.y === items[i].y);
        if (stable) return;
        items = visible;
        draw();
      }
      if (performance.now() < until) frame = requestAnimationFrame(update);
      else if (!items.length && !labels.length) stop();
    }
    frame = requestAnimationFrame(update);
  }

  function start() {
    active = true;
    refresh();
  }

  // Clicks a control that shows more targets, then labels those.
  function follow(point: Point, previous?: HTMLElement, wait?: number) {
    stop();
    void click(point).then(() => {
      if (active) return;
      active = true;
      refresh(previous, wait);
    });
  }

  function closeMenu(menu: HTMLElement) {
    if (menu.hasAttribute("data-hint-dropdown")) menu.dispatchEvent(new CustomEvent("envim:hint-close"));
    else {
      window.removeEventListener("keydown", keydown, true);
      try {
        menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      } finally {
        window.addEventListener("keydown", keydown, true);
      }
    }
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (normalShortcut(event)) {
      // Neovim gets the key while its command line is open.
      if ((event.target as HTMLElement).dataset?.cmdline) return;
      // With nothing to close, normal mode itself moves to the pane under the cursor.
      if (!active && !dropdowns().length && isNormal?.()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        stop();
        dropdowns().reverse().forEach(closeMenu);
        enterNormal?.();
      }
      return;
    }
    if (!active && !event.ctrlKey && !event.altKey && !event.metaKey && event.key === "f" &&
      event.target instanceof HTMLElement && event.target.closest('[role="dialog"]') &&
      !event.target.matches("input, textarea, select, [contenteditable=true]")) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) start();
      return;
    }
    if (!active) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (event.key === "Escape") {
      stop();
      dropdowns().reverse().forEach(closeMenu);
      return;
    }
    if (event.key === "Backspace") {
      if (prefix) {
        prefix = prefix.slice(0, -1);
        if (!prefix && scope === document.body) {
          closePage();
          openPage();
        } else if (prefix.startsWith("s")) filterPage(prefix);
        draw();
      } else if (scope.matches("[data-menu-dropdown]")) {
        closeMenu(scope);
        refresh(scope);
      }
      return;
    }
    // A long menu only labels what is visible.
    if ((event.ctrlKey || event.metaKey) && scope.matches("[data-menu-dropdown]")) {
      const delta = scrollDelta(event.key, scope.clientHeight);
      if (delta?.y) scope.scrollBy({ top: delta.y });
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey || !/^[a-z]$/i.test(event.key)) return;
    const next = prefix + event.key.toLowerCase();
    if (page && next.startsWith("s") && labels.some(label => label.startsWith(next))) {
      cancelAnimationFrame(frame);
      prefix = next;
      draw();
      filterPage(next);
      return;
    }
    const item = items.find(({ label }) => label === next);
    if (!item) {
      if (items.some(({ label }) => label.startsWith(next))) {
        cancelAnimationFrame(frame);
        closePage();
        prefix = next;
        draw();
      }
      return;
    }
    const { element, x, y } = item;
    const current = point(element);
    if (!current || Math.abs(current.x - x) > 2 || Math.abs(current.y - y) > 2) return refresh();
    document.dispatchEvent(new window.CustomEvent("envim:hint-target", { detail: current }));
    const selectWindow = windowHints.get(element);
    if (selectWindow) {
      stop();
      selectWindow();
      return;
    }
    // Scroll regions and message bodies are only moved to.
    if (element.closest(".acp-message") && !element.matches(selector)) {
      stop();
      enterNormal?.();
      return;
    }
    if (element.hasAttribute("data-hint-menu") || element.getAttribute("aria-haspopup") === "menu") {
      follow(current, scope, 500);
    } else if (element.matches('[data-hint-key="a"],[data-hint-key="g"]')) {
      follow(current);
    } else {
      stop();
      void click(current);
    }
  }

  function onScroll(event: Event) {
    if (active && event.target === scope && scope.matches("[data-menu-dropdown]")) refresh();
    else stop();
  }

  document.addEventListener("envim:dialog-change", stop);
  document.addEventListener("envim:show-hints", start);
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("resize", stop);
  window.addEventListener("blur", stop);
  document.addEventListener("scroll", onScroll, true);
  return {
    start,
    dispose() {
      stop();
      document.removeEventListener("envim:dialog-change", stop);
      document.removeEventListener("envim:show-hints", start);
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("pointerdown", stop, true);
      window.removeEventListener("resize", stop);
      window.removeEventListener("blur", stop);
      document.removeEventListener("scroll", onScroll, true);
    },
  };
}
