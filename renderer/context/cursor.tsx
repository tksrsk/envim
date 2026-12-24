import type { BrowserTabCommand } from "common/interface";
import React from "react";
import { useApp } from "renderer/context/app";

type Point = { x: number; y: number };
interface PageActions {
  area: HTMLElement;
  command: (...args: BrowserTabCommand) => Promise<unknown>;
  cursorRect: () => Point & { width: number; height: number };
  toggleSelection: (line: boolean, repeat: boolean) => void;
  capture: (full: boolean) => void;
  escape: () => void;
  find: (forward: boolean) => void;
  edge: (top: boolean) => void;
  open: () => void;
  cycle: (offset: -1 | 1) => void;
  close: () => void;
  address: () => void;
  search: () => void;
  focus: () => void;
}

function useCursorState() {
  const { grid } = useApp();
  const page = React.useRef<PageActions | null>(null);
  const [position, move] = React.useState<Point>({ x: 8, y: 8 });
  const width = Math.max(1, grid.col2X(1));
  const height = Math.max(1, grid.row2Y(1));
  const x = Math.max(0, Math.min(position.x, window.innerWidth - width));
  const y = Math.max(0, Math.min(position.y, window.innerHeight - height));

  React.useEffect(() => {
    const resize = () => move(current => ({ ...current }));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const cell = React.useMemo(() => ({ x, y, width, height }), [x, y, width, height]);
  function hit() {
    const target = document.elementFromPoint(x, y);
    const browser = page.current;
    return { target, browser: browser?.area.contains(target) ? browser : undefined };
  }

  return { cell, move, page, hit };
}

const CursorContext = React.createContext<ReturnType<typeof useCursorState> | null>(null);
export function CursorProvider({ children }: React.PropsWithChildren) {
  const cursor = useCursorState();
  return <CursorContext.Provider value={cursor}>{children}</CursorContext.Provider>;
}

export function useCursor() {
  return React.useContext(CursorContext)!;
}
