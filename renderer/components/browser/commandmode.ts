import React from "react";

import type { BrowserTabCommand, IBrowserTab } from "common/interface";
import { Emit } from "renderer/utils/emit";
import { useApp } from "renderer/context/app";
import { useFocus } from "renderer/context/focus";

type InputRef = React.RefObject<HTMLInputElement | null>;
type Anchor = { x: number; y: number; line: boolean };

const cursors = new Map<number, { x: number; y: number }>();

interface Options {
  tab: IBrowserTab;
  area: React.RefObject<HTMLDivElement | null>;
  commandInput: InputRef;
  address: InputRef;
  searchInput: InputRef;
  search: string;
  command: <T = unknown>(...command: BrowserTabCommand) => Promise<T>;
}

export function useCommandMode({ tab, area, commandInput, address, searchInput, search, command }: Options) {
  const { grid } = useApp();
  const pendingJump = React.useRef(Promise.resolve());
  const cursorRevision = React.useRef(0);
  const [anchor, setAnchor] = React.useState<Anchor>();
  const { active } = useFocus();
  const mode = active && active === commandInput.current ? anchor ? "visual" : "command" : undefined;

  function cursorRect() {
    const width = grid.col2X(1);
    const height = grid.row2Y(1);
    const cursor = cursors.get(tab.id) ?? { x: 0, y: 0 };
    const x = Math.max(0, Math.min(cursor.x, (area.current?.clientWidth ?? 0) - width));
    const y = Math.max(0, Math.min(cursor.y, (area.current?.clientHeight ?? 0) - height));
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

  function focusCommand() {
    if (tab.url === "about:blank") address.current?.focus();
    else commandInput.current?.focus();
  }

  function onTextKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    focusCommand();
  }

  function move(nextX: number, nextY: number) {
    cursorRevision.current++;
    placeCursor(nextX, nextY);
  }

  function placeCursor(nextX: number, nextY: number) {
    cursors.set(tab.id, { x: nextX, y: nextY });
    const point = cursorRect();
    cursors.set(tab.id, point);
    void command("cursor", { point, selection: selectionRect() });
  }

  function jumpToElement(direction: "next" | "previous") {
    const revision = cursorRevision.current;
    pendingJump.current = pendingJump.current.then(async () => {
      if (revision !== cursorRevision.current) return;
      const target = await command<{ x: number; y: number } | null>("cursor-element", { direction, point: cursorRect() });
      if (target && revision === cursorRevision.current) placeCursor(target.x, target.y);
    }).catch(() => {});
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    const { x, y, width, height } = cursorRect();

    if (event.ctrlKey || event.metaKey) {
      switch (event.key) {
        case "r": return void command("reload");
        case "o": return void command("back");
        case "i": return void command("forward");
        case "h": case "j": case "k": case "l": case "u": case "d": return void command("scroll", { direction: event.key, point: cursorRect() });
        case "t": return void Emit.send("browser:open", "");
      }
      return;
    }

    const right = area.current?.clientWidth ?? 0;
    const bottom = area.current?.clientHeight ?? 0;
    switch (event.key) {
      case "h": return move(x - width, y);
      case "j": return move(x, y + height);
      case "k": return move(x, y - height);
      case "l": return move(x + width, y);
      case "H": return move(x, 0);
      case "M": return move(x, Math.floor(bottom / 2));
      case "L": return move(x, bottom);
      case "0": return move(0, y);
      case "$": return move(right, y);
      case "b": return jumpToElement("previous");
      case "w": return jumpToElement("next");
      case "n": case "N": return void (search ? command("find", search, event.key === "n") : command("stop-find"));
      case "g": case "G":
        void command("scroll-edge", event.key === "g" ? "top" : "bottom");
        return move(x, event.key === "g" ? 0 : bottom);
      case "v": case "V": {
        const line = event.key === "V";
        const next = anchor?.line === line ? undefined : { x, y, line };
        setAnchor(next);
        return void command("selection", next ? selectionRect(next) : cursorRect());
      }
      case "y":
        if (anchor) {
          void command("capture", selectionRect());
          setAnchor(undefined);
          void command("selection", cursorRect());
        }
        return;
      case "Y": if (!anchor) void command("capture"); return;
      case "-": return void command("zoom", Math.max(-0.9, tab.zoom - 0.1));
      case "+": return void command("zoom", Math.min(2, tab.zoom + 0.1));
      case "i": return void command("focus");
      case "q": return void Emit.send("browser:tabs:close", tab.id);
      case ":": return address.current?.focus();
      case "/": return searchInput.current?.focus();
      case "Escape":
        cursorRevision.current++;
        if (!anchor) void command("send-escape");
        setAnchor(undefined);
        void command("selection", cursorRect());
        return void command(tab.loading ? "stop" : "stop-find");
      case "Enter": {
        const revision = cursorRevision.current;
        return void pendingJump.current.then(async () => {
          if (revision === cursorRevision.current) await command("cursor-click", cursorRect());
        }).catch(() => {});
      }
    }
  }

  function onFocus() {
    void command("selection", selectionRect());
  }

  function onBlur() {
    cursorRevision.current++;
    setAnchor(undefined);
    void command("selection", null);
  }

  return { mode, move, cursorRect, selectionRect, focusCommand, onTextKey, onKeyDown, onFocus, onBlur };
}
