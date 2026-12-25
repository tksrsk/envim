import React from "react";
import type { PageHints } from "renderer/components/uiHints";
import { useCursor } from "renderer/context/cursor";

import type { BrowserTabCommand, IBrowserTab } from "common/interface";
import { Emit } from "renderer/utils/emit";
import { useFocus } from "renderer/context/focus";

type InputRef = React.RefObject<HTMLInputElement | null>;
type Point = { x: number; y: number };

interface Options {
  tab: IBrowserTab;
  owned: boolean;
  shared: boolean;
  area: React.RefObject<HTMLDivElement | null>;
  address: InputRef;
  searchInput: InputRef;
  search: string;
  command: <T = unknown>(...command: BrowserTabCommand) => Promise<T>;
}

export function useBrowserActions({ tab, owned, shared, area, address, searchInput, search, command }: Options) {
  const { cell, move: moveCursor, page, hit } = useCursor();
  const [element, setElement] = React.useState(false);
  const { active, layers } = useFocus();
  const focused = !tab.focused && !!active && active === layers?.normal.current;
  const inside = React.useRef(false);
  const picking = shared && element && focused;

  React.useLayoutEffect(() => {
    if (!picking) return;
    const stop = () => setElement(false);
    window.addEventListener("blur", stop);
    void command("picking", true);
    return () => {
      window.removeEventListener("blur", stop);
      void command("picking", false);
      stop();
    };
  }, [picking, command]);

  function cursorPoint() {
    const rect = area.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(cell.x + cell.width / 2 - rect.left, rect.width - 1)),
      y: Math.max(0, Math.min(cell.y + cell.height / 2 - rect.top, rect.height - 1)),
    };
  }

  function focusNormal() {
    setElement(false);
    if (!layers || !area.current) return;
    layers.normal.current?.focus();
    if (!hit().browser) move(0, 0);
  }

  function onTextKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    focusNormal();
  }

  // Centers the cursor cell on a point of the page area.
  function move(nextX: number, nextY: number) {
    const rect = area.current?.getBoundingClientRect();
    if (!rect) return;
    moveCursor({
      x: Math.ceil(rect.left) + Math.max(0, Math.min(nextX - cell.width / 2, rect.width - cell.width)),
      y: Math.ceil(rect.top) + Math.max(0, Math.min(nextY - cell.height / 2, rect.height - cell.height)),
    });
  }

  // Main moves the keyboard to the page when the click landed on a field.
  async function click(point: Point) {
    if (!await command<boolean>("cursor-click", point)) layers?.normal.current?.focus();
  }

  React.useLayoutEffect(() => {
    function register(event: Event) {
      if (!area.current) return;
      const detail = (event as CustomEvent<{ page?: PageHints }>).detail;
      detail.page = {
        open: () => command<string[] | null>("cursor-hints", true),
        input: prefix => command("cursor-hints", prefix),
        click: point => {
          move(point.x, point.y);
          void click(point);
        },
      };
    }
    document.addEventListener("envim:ui-hints", register);
    return () => document.removeEventListener("envim:ui-hints", register);
  }, [command, cell.width, cell.height]);

  function escape() {
    if (picking) return setElement(false);
    if (owned) return;
    void command("send-escape");
    void command(tab.loading ? "stop" : "stop-find");
  }

  React.useLayoutEffect(() => {
    const element = area.current;
    if (!element) return;
    page.current = {
      area: element, owned, shared, command, cursorPoint, click, escape,
      input: () => tab.url === "about:blank" ? address.current?.focus() : void command("focus"),
      pick: () => setElement(!picking),
      find: forward => void (search ? command("find", search, forward) : command("stop-find")),
      close: () => void Emit.send("browser:tabs:close", tab.id),
      address: () => address.current?.focus(),
      search: () => searchInput.current?.focus(),
    };
    return () => { page.current = null; };
  });

  React.useLayoutEffect(() => {
    const visible = focused && !!hit().browser;
    if (visible) void command("cursor", cursorPoint());
    else if (inside.current) setElement(false);
    inside.current = visible;
  }, [focused, cell, command]);

  return { picking, move, click, cursorPoint, focusNormal, onTextKey };
}
