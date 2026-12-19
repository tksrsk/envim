import React from "react";

import type { BrowserTabCommand, IBrowserTab } from "common/interface";
import { Emit } from "renderer/utils/emit";
import { useApp } from "renderer/context/app";
import { useFocus } from "renderer/context/focus";

type InputRef = React.RefObject<HTMLInputElement | null>;
type Anchor = { x: number; y: number; line: boolean };

let cursor = { x: 0, y: 0 };

interface Options {
  tab: IBrowserTab;
  shared: boolean;
  area: React.RefObject<HTMLDivElement | null>;
  commandInput: InputRef;
  address: InputRef;
  searchInput: InputRef;
  search: string;
  command: <T = unknown>(...command: BrowserTabCommand) => Promise<T>;
}

export function useCommandMode({ tab, shared, area, commandInput, address, searchInput, search, command }: Options) {
  const { grid } = useApp();
  const hints = React.useRef<{ labels?: string[]; prefix: string; selecting?: boolean }>(undefined);
  const [visual, setVisual] = React.useState<Anchor | "element">();
  const anchor = shared || visual === "element" ? undefined : visual;
  const { active } = useFocus();
  const focused = active && active === commandInput.current;
  const picking = shared && visual === "element" && focused;
  const mode = focused ? picking || anchor ? "visual" : "command" : undefined;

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
    const width = grid.col2X(1);
    const height = grid.row2Y(1);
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
    setVisual(undefined);
    if (!shared && tab.url === "about:blank") address.current?.focus();
    else commandInput.current?.focus();
  }

  function onTextKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    focusCommand();
  }

  function move(nextX: number, nextY: number) {
    cancelHints();
    placeCursor(nextX, nextY);
  }

  function placeCursor(nextX: number, nextY: number) {
    cursor = { x: nextX, y: nextY };
    const point = cursorRect();
    cursor = point;
    void command("cursor", { point, selection: selectionRect() });
  }

  function cancelHints() {
    if (!hints.current) return;
    hints.current = undefined;
    void command("cursor-hints", null).catch(() => {});
  }

  React.useEffect(() => () => {
    if (!hints.current) return;
    hints.current = undefined;
    void command("cursor-hints", null).catch(() => {});
  }, [tab.id, tab.url, command]);

  function showHints() {
    const session: NonNullable<typeof hints.current> = { prefix: "" };
    hints.current = session;
    void command<string[] | null>("cursor-hints", cursorRect()).catch(() => null).then(labels => {
      if (hints.current !== session) return;
      if (labels?.length) session.labels = labels;
      else hints.current = undefined;
    });
  }

  function onHintKey(event: React.KeyboardEvent<HTMLInputElement>, session: NonNullable<typeof hints.current>) {
    const { key, ctrlKey, metaKey, altKey, repeat } = event;
    if (ctrlKey || metaKey || altKey || key.length !== 1) return cancelHints();
    if (repeat || !session.labels || session.selecting) return;

    const prefix = session.prefix + key.toLowerCase();
    if (!session.labels.some(label => label.startsWith(prefix))) return cancelHints();
    session.prefix = prefix;
    session.selecting = session.labels.includes(prefix);
    void command<{ x: number; y: number } | null>("cursor-hints", prefix).then(target => {
      if (!session.labels?.includes(prefix) || hints.current !== session) return;
      hints.current = undefined;
      if (target) placeCursor(target.x, target.y);
    }).catch(() => {
      if (hints.current === session) cancelHints();
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (hints.current) return onHintKey(event, hints.current);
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
      case "b": return move(x - width * 15, y);
      case "w": return move(x + width * 15, y);
      case "f": if (!event.repeat) showHints(); return;
      case "n": case "N": return void (search ? command("find", search, event.key === "n") : command("stop-find"));
      case "g": case "G":
        void command("scroll-edge", event.key === "g" ? "top" : "bottom");
        return move(x, event.key === "g" ? 0 : bottom);
      case "v": case "V": {
        if (shared) {
          if (!event.repeat) setVisual(picking ? undefined : "element");
          return;
        }
        const line = event.key === "V";
        const next = anchor?.line === line ? undefined : { x, y, line };
        setVisual(next);
        return void command("selection", next ? selectionRect(next) : cursorRect());
      }
      case "y":
        if (anchor) {
          void command("capture", selectionRect());
          setVisual(undefined);
          void command("selection", cursorRect());
        }
        return;
      case "Y": if (!anchor) void command("capture"); return;
      case "-": return void command("zoom", -0.1);
      case "+": return void command("zoom", 0.1);
      case "i": if (!shared) void command("focus"); return;
      case "Tab": return void Emit.send("browser:tabs:select", "tab", tab.id, event.shiftKey ? -1 : 1);
      case "q": return void Emit.send("browser:tabs:close", tab.id);
      case ":": return address.current?.focus();
      case "/": return searchInput.current?.focus();
      case "Escape":
        if (picking) return setVisual(undefined);
        if (!anchor) void command("send-escape");
        setVisual(undefined);
        void command("selection", cursorRect());
        return void command(tab.loading ? "stop" : "stop-find");
      case "Enter": return void command("cursor-click", cursorRect());
    }
  }

  function onFocus() {
    void command("selection", selectionRect());
  }

  function onBlur() {
    cancelHints();
    setVisual(undefined);
    void command("selection", null);
  }

  return { mode, move, cursorRect, selectionRect, focusCommand, onTextKey, onKeyDown, onFocus, onBlur };
}
