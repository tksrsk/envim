import React from "react";
import type { PageHints } from "renderer/components/uiHints";
import { useCursor } from "renderer/context/cursor";

import type { BrowserTabCommand, IBrowserTab } from "common/interface";
import { Emit } from "renderer/utils/emit";
import { useFocus } from "renderer/context/focus";

type InputRef = React.RefObject<HTMLInputElement | null>;
type Anchor = { x: number; y: number; line: boolean };

interface Options {
  tab: IBrowserTab;
  shared: boolean;
  area: React.RefObject<HTMLDivElement | null>;
  address: InputRef;
  searchInput: InputRef;
  search: string;
  command: <T = unknown>(...command: BrowserTabCommand) => Promise<T>;
}

export function useBrowserActions({ tab, shared, area, address, searchInput, search, command }: Options) {
  const { cell, move: moveCursor, page, hit } = useCursor();
  const [visual, setVisual] = React.useState<Anchor | "element">();
  const anchor = shared || visual === "element" ? undefined : visual;
  const { active, layers } = useFocus();
  const focused = !tab.focused && !!active && active === layers?.normal.current;
  const [inside, setInside] = React.useState(false);
  const picking = shared && visual === "element" && focused;
  const overPage = focused && inside;

  React.useLayoutEffect(() => {
    if (!picking) return;
    const stop = () => setVisual(undefined);
    window.addEventListener("blur", stop);
    void command("picking", true);
    return () => {
      window.removeEventListener("blur", stop);
      void command("picking", false);
      stop();
    };
  }, [picking, command]);

  function cursorRect() {
    const { width, height } = cell;
    const rect = area.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(cell.x - rect.left, rect.width - width));
    const y = Math.max(0, Math.min(cell.y - rect.top, rect.height - height));
    return { x, y, width, height };
  }

  function selectionRect(start = anchor) {
    const point = cursorRect();
    if (!start) return point;
    return {
      x: start.line ? 0 : Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: start.line ? area.current?.clientWidth ?? 0 : Math.abs(point.x - start.x) + point.width,
      height: Math.abs(point.y - start.y) + point.height,
    };
  }

  function focusPage() {
    if (shared) return;
    if (layers) layers.last = address;
    if (tab.url === "about:blank") address.current?.focus();
    else void command("focus");
  }

  function focusNormal() {
    setVisual(undefined);
    if (!layers || !area.current) return;
    layers.last = address;
    layers.normal.current?.focus();
    if (!hit().browser) move(0, 0);
  }

  function onTextKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    focusNormal();
  }

  function move(nextX: number, nextY: number) {
    const rect = area.current?.getBoundingClientRect();
    if (!rect) return;
    moveCursor({
      x: Math.ceil(rect.left) + Math.max(0, Math.min(nextX, rect.width - cell.width)),
      y: Math.ceil(rect.top) + Math.max(0, Math.min(nextY, rect.height - cell.height)),
    });
  }

  React.useLayoutEffect(() => {
    function register(event: Event) {
      if (!area.current) return;
      const detail = (event as CustomEvent<{ page?: PageHints }>).detail;
      detail.page = {
        open: () => command<string[] | null>("cursor-hints", cursorRect()),
        input: prefix => command("cursor-hints", prefix),
        move,
      };
    }
    document.addEventListener("envim:ui-hints", register);
    return () => document.removeEventListener("envim:ui-hints", register);
  }, [command, cell.width, cell.height]);

  function toggleSelection(line: boolean, repeat: boolean) {
    if (shared) {
      if (!repeat) setVisual(picking ? undefined : "element");
      return;
    }
    const { x, y } = cursorRect();
    const next = anchor?.line === line ? undefined : { x, y, line };
    setVisual(next);
    void command("selection", next ? selectionRect(next) : cursorRect());
  }

  function capture(full: boolean) {
    if (full) {
      if (!anchor) void command("capture");
    } else if (anchor) {
      void command("capture", selectionRect());
      setVisual(undefined);
      void command("selection", cursorRect());
    }
  }

  function escape() {
    if (picking) return setVisual(undefined);
    if (!anchor) void command("send-escape");
    setVisual(undefined);
    void command("selection", cursorRect());
    void command(tab.loading ? "stop" : "stop-find");
  }

  React.useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    page.current = {
      area: element, focus: focusPage, command, cursorRect, toggleSelection, capture, escape,
      find: forward => void (search ? command("find", search, forward) : command("stop-find")),
      edge: top => {
        void command("scroll-edge", top ? "top" : "bottom");
        move(cursorRect().x, top ? 0 : element.clientHeight);
      },
      open: () => void Emit.send("browser:open", ""),
      cycle: offset => void Emit.send("browser:tabs:select", "tab", tab.id, offset),
      close: () => void Emit.send("browser:tabs:close", tab.id),
      address: () => address.current?.focus(),
      search: () => searchInput.current?.focus(),
    };
    return () => { page.current = null; };
  });

  React.useLayoutEffect(() => {
    const visible = focused && !!hit().browser;
    setInside(visible);
    if (visible) void command("cursor", { point: cursorRect(), selection: selectionRect() });
    else if (inside) {
      setVisual(undefined);
      void command("selection", null);
    }
  }, [focused, cell, command]);

  return { overPage, visual: overPage && !!(picking || anchor), move, cursorRect, selectionRect, focusNormal, onTextKey };
}
