import { isEditable, scrollDelta } from "common/normalKeys";
import { findScrollable } from "common/scroll";
import type { PageActions } from "renderer/context/cursor";
import type { FocusLayers } from "renderer/context/focus";
import { appClick } from "renderer/normal/click";
import type { Action } from "renderer/normal/keymap";
import { cursorMotion } from "renderer/utils/cursorMotion";

export interface Context {
  key: string;
  cell: { x: number; y: number; width: number; height: number };
  target: Element | null;
  layers?: FocusLayers;
  page: PageActions | null;
  dialog?: HTMLElement | null;
  move: (point: { x: number; y: number }) => void;
  neovim: (winid: number, command: string) => void;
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

// The scrolled element never leaves the dialog.
function scrollable({ key, target, dialog }: Context, direction = axis(key)) {
  const element = findScrollable(target, direction, sign(key));
  return dialog && !dialog.contains(element) ? null : element;
}

const common = {
  move: ({ key, cell, move }: Context) => move(cursorMotion(key, cell, window.innerWidth, window.innerHeight)!),
  hints: () => void document.dispatchEvent(new Event("envim:show-hints")),
  click: (context: Context) => {
    if (context.dialog && !context.dialog.contains(context.target)) return;
    void appClick(center(context), context.layers);
  },
  scroll: (context: Context) => {
    const element = scrollable(context);
    if (element) scrollBy(element, context.key);
  },
  edge: (context: Context) => scrollToEdge(scrollable(context, "y"), context.key),
  input: ({ page, layers }: Context) => {
    if (page && !page.owned) page.input();
    else layers?.primary?.current?.focus({ preventScroll: true });
  },
};

// Every pane states every action: its own handler, the common one, or nothing.
type Pane = { [A in Action]: Handler | null | (A extends keyof typeof common ? "common" : never) };

const windowOf = (target: Element | null) => Number(target?.closest<HTMLElement>(".envim-grid")?.dataset.winid);

const editor = {
  move: "common", hints: "common", click: "common",
  scroll: context => {
    const { key, target } = context;
    if (key === "u" || key === "d") {
      const winid = windowOf(target);
      if (winid > 0) context.neovim(winid, key === "u" ? "normal! \x15" : "normal! \x04");
      return;
    }
    // The grid turns a row / column of wheel delta into one 'mousescroll' step (3 lines, 6 columns).
    const { x, y } = scrollDelta(key, 0)!;
    const point = center(context);
    target?.dispatchEvent(new WheelEvent("wheel", { bubbles: true, clientX: point.x, clientY: point.y, deltaX: x / 6, deltaY: y / 3 }));
  },
  edge: ({ key, target, neovim }) => {
    const winid = windowOf(target);
    if (winid > 0) neovim(winid, key === "g" ? "normal! gg" : "normal! G");
  },
  input: ({ layers }) => layers?.primary?.current?.focus({ preventScroll: true }),
  escape: null, search: null, find: null, close: null, submit: null,
  address: null, zoom: null, history: null, reload: null, pick: null,
} satisfies Pane;

const click: Handler = context => void context.page!.click(context.page!.cursorPoint());

const browser = {
  move: "common", hints: "common", click,
  scroll: ({ key, page }) => void page!.command("scroll", { direction: key as "h", point: page!.cursorPoint() }),
  edge: ({ key, page }) => void page!.command("scroll-edge", { edge: key === "g" ? "top" : "bottom", point: page!.cursorPoint() }),
  input: ({ page }) => page!.input(),
  escape: ({ page }) => page!.escape(),
  search: ({ page }) => page!.search(),
  find: ({ key, page }) => page!.find(key === "n"),
  close: ({ page }) => page!.close(),
  submit: null,
  address: ({ page }) => page!.address(),
  zoom: ({ key, page }) => void page!.command("zoom", key === "-" ? -0.1 : 0.1),
  history: ({ key, page }) => void page!.command(key === "o" ? "back" : "forward"),
  reload: ({ page }) => void page!.command("reload"),
  pick: null,
} satisfies Pane;

// A tab shared with an agent, by this session or another: no input reaches it.
const agentTab = {
  move: "common", hints: "common",
  // Main only confirms a pick.
  click,
  scroll: null, edge: null, input: null,
  escape: ({ page }) => page!.escape(),
  search: null, find: null, close: null, submit: null, address: null, zoom: null, history: null, reload: null,
  pick: ({ page }) => { if (page!.shared) page!.pick(); },
} satisfies Pane;

// The scroller under the cursor, else the conversation.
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
  input: ({ layers }) => layers!.acp!.input.current?.focus(),
  escape: ({ layers }) => layers!.acp!.clearSearch(),
  search: ({ layers }) => layers!.acp!.search(),
  find: ({ key, layers }) => layers!.acp!.find(key === "n" ? 1 : -1),
  close: ({ layers }) => layers!.acp!.cancel(),
  submit: ({ layers }) => layers!.acp!.submit(),
  address: null, zoom: null, history: null, reload: null, pick: null,
} satisfies Pane;

const dom = {
  move: "common", hints: "common", click: "common", scroll: "common", edge: "common", input: "common",
  escape: null, search: null, find: null, close: null, submit: null,
  address: null, zoom: null, history: null, reload: null, pick: null,
} satisfies Pane;

const dialog = {
  move: "common", hints: "common", click: "common", scroll: "common", edge: "common",
  input: ({ target, dialog }) => {
    const fields = [...dialog!.querySelectorAll<HTMLElement>("input, textarea, select, iframe, [contenteditable]")]
      .filter(field => isEditable(field) && !field.matches(":disabled") && field.getClientRects().length);
    (fields.find(field => field.contains(target)) ?? fields[0])?.focus();
  },
  // Escape and Tab are left to the modal.
  escape: null, search: null, find: null, close: null, submit: null,
  address: null, zoom: null, history: null, reload: null, pick: null,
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
