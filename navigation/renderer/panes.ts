import { navigationEvents } from "envim/shared/common/events";
import { scrollDelta } from "envim/navigation/common/normalkeys";
import { findScrollable } from "envim/navigation/common/scroll";
import type { PageActions } from "envim/navigation/renderer/cursor";
import type { FocusLayers } from "envim/navigation/renderer/focus";
import { appClick } from "envim/navigation/renderer/click";
import type { Action } from "envim/navigation/renderer/keymap";
import { cursorMotion } from "envim/navigation/renderer/cursormotion";
import { dispatchDomEvent } from "envim/shared/renderer/domevent";

export { selectionRect } from "envim/navigation/renderer/cursormotion";

export interface Context {
  select: (line: boolean) => void;
  key: string;
  cell: { x: number; y: number; width: number; height: number };
  target: Element | null;
  layers?: FocusLayers;
  page: PageActions | null;
  dialog?: HTMLElement | null;
  move: (point: { x: number; y: number }) => void;
  neovim: (winid: number, command: string) => void;
  editorAction: (key: ":" | "/" | "n" | "N" | "q", winid: number, tabId?: number) => void;
}

type Handler = (context: Context) => void;

const center = ({ cell }: Context) => ({ x: cell.x + cell.width / 2, y: cell.y + cell.height / 2 });
const axis = (key: string): "x" | "y" => key === "h" || key === "l" ? "x" : "y";
const sign = (key: string) => ["h", "k", "u", "g"].includes(key) ? -1 : 1;

function scrollBy(element: Element, key: string) {
  const { x, y } = scrollDelta(key, element.clientHeight)!;
  element.scrollBy({ left: x, top: y, behavior: "smooth" });
}

function scrollToEdge(element: Element | null | undefined, key: string) {
  element?.scrollTo({ top: key === "g" ? 0 : element.scrollHeight, behavior: "smooth" });
}

function scrollable({ key, target, dialog }: Context, direction = axis(key)) {
  const element = findScrollable(target, direction, sign(key));
  return dialog && !dialog.contains(element) ? null : element;
}

const common = {
  pick: ({ key, select }: Context) => select(key === "V"),
  move: ({ key, cell, move }: Context) => move(cursorMotion(key, cell, window.innerWidth, window.innerHeight)!),
  hints: () => void dispatchDomEvent(document, navigationEvents.dom.hintRequested),
  click: (context: Context) => {
    if (context.dialog && !context.dialog.contains(context.target)) return;
    void appClick(center(context), context.layers);
  },
  scroll: (context: Context) => {
    const element = scrollable(context);
    if (element) scrollBy(element, context.key);
  },
  edge: (context: Context) => scrollToEdge(scrollable(context, "y"), context.key),
};

type Pane = { [A in Action]: Handler | null | (A extends keyof typeof common ? "common" : never) };

const windowOf = (target: Element | null) => Number(target?.closest<HTMLElement>(".envim-grid")?.dataset.winid);

function edit({ editorAction, key, target }: Context) {
  const winid = windowOf(target);
  if (winid > 0 && (key === ":" || key === "/" || key === "n" || key === "N" || key === "q")) editorAction(key, winid);
}

const editor = {
  move: "common", hints: "common",
  click: "common",
  scroll: context => {
    const { key, target } = context;
    if (key === "u" || key === "d") {
      const winid = windowOf(target);
      if (winid > 0) context.neovim(winid, key === "u" ? "normal! \x15" : "normal! \x04");
      return;
    }
    const { x, y } = scrollDelta(key, 0)!;
    const point = center(context);
    target?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: point.x, clientY: point.y, deltaX: x / 6, deltaY: y / 3 }));
  },
  edge: ({ key, target, neovim }) => {
    const winid = windowOf(target);
    if (winid > 0) neovim(winid, key === "g" ? "normal! gg" : "normal! G");
  },
  escape: null, search: edit, find: edit, close: edit,
  address: edit, zoom: null, history: null, reload: null, pick: "common", copy: null,
} satisfies Pane;

const browser = {
  move: "common", hints: "common",
  click: ({ page }) => void page!.click(page!.cursorPoint(), true),
  scroll: ({ key, page }) => void page!.command("scroll", { direction: key as "h", point: page!.cursorPoint() }),
  edge: ({ key, page }) => void page!.command("scroll-edge", { edge: key === "g" ? "top" : "bottom", point: page!.cursorPoint() }),
  escape: ({ page }) => page!.escape(),
  search: ({ page }) => page!.search(),
  find: ({ key, page }) => page!.find(key === "n"),
  close: ({ page }) => page!.close(),
  address: ({ page }) => page!.address(),
  zoom: ({ key, page }) => void page!.command("zoom", key === "-" ? -0.1 : 0.1),
  history: ({ key, page }) => void page!.command(key === "o" ? "back" : "forward"),
  reload: ({ page }) => void page!.command("reload"),
  pick: "common",
  copy: ({ key, page }) => page!.copy(key === "Y"),
} satisfies Pane;

const agentTab = {
  move: "common", hints: "common",
  click: ({ page }) => void page!.click(page!.cursorPoint()),
  scroll: null, edge: null,
  escape: ({ page }) => page!.escape(),
  search: null, find: null, close: null, address: null, zoom: null, history: null, reload: null,
  pick: context => {
    if (context.page!.shared && context.key === "v") context.page!.pick(false);
    else common.pick(context);
  },
  copy: ({ key, page }) => page!.copy(key === "Y"),
} satisfies Pane;

function acpScroller({ key, target, layers }: Context, direction: "x" | "y") {
  const element = findScrollable(target, direction, sign(key));
  return element && layers!.acp!.panel.contains(element) ? element : direction === "y" ? layers!.acp!.messages() : null;
}

const acp = {
  move: "common", hints: "common", click: "common",
  scroll: context => {
    const element = acpScroller(context, axis(context.key));
    if (element) scrollBy(element, context.key);
  },
  edge: context => scrollToEdge(acpScroller(context, "y"), context.key),
  escape: ({ layers }) => layers!.acp!.clearSearch(),
  search: ({ layers }) => layers!.acp!.search(),
  find: ({ key, layers }) => layers!.acp!.find(key === "n" ? 1 : -1),
  close: null,
  address: null, zoom: null, history: null, reload: null, pick: "common", copy: null,
} satisfies Pane;

const dom = {
  move: "common", hints: "common", click: "common", scroll: "common", edge: "common",
  escape: null, search: null, find: null, close: null,
  address: null, zoom: null, history: null, reload: null, pick: "common", copy: null,
} satisfies Pane;

const dialog = {
  move: "common", hints: "common", click: "common", scroll: "common", edge: "common",
  escape: null, search: null, find: null, close: null,
  address: null, zoom: null, history: null, reload: null, pick: "common", copy: null,
} satisfies Pane;

export const panes = { editor, browser, agentTab, acp, dom, dialog };

export function paneAt({ target, dialog, layers, page }: Context): keyof typeof panes {
  if (dialog) return "dialog";
  if (layers?.acp?.panel.contains(target)) return "acp";
  if (page?.area.contains(target)) return page.owned ? "agentTab" : "browser";
  return target?.closest(".envim-grid") ? "editor" : "dom";
}

export function paneHandler(action: Action, context: Context): Handler | undefined {
  const handler: Handler | "common" | null = panes[paneAt(context)][action];
  if (handler === "common") return common[action as keyof typeof common];
  return handler ?? undefined;
}
