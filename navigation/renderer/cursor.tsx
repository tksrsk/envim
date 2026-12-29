import type { IBrowserTabCommand } from "envim/shared/common/types/browser";
import React from "react";
import { useApp } from "envim/shared/renderer/appcontext";

type Point = { x: number; y: number };
export interface PageActions {
  area: HTMLElement;
  owned: boolean;
  shared: boolean;
  command: (...args: IBrowserTabCommand) => Promise<unknown>;
  cursorPoint: () => Point;
  click: (point: Point, enter?: boolean) => Promise<void>;
  escape: () => void;
  pick: (line: boolean) => void;
  copy: (full: boolean) => void;
  find: (forward: boolean) => void;
  close: () => void;
  address: () => void;
  search: () => void;
}

function useCursorState() {
  const { grid } = useApp();
  const [anchor, setAnchor] = React.useState<Point & { line: boolean }>();
  const [copies, setCopies] = React.useState(0);
  const ready = React.useRef<Promise<boolean> | null>(null);
  const page = React.useRef<PageActions | null>(null);
  const [position, move] = React.useState<Point>({ x: 8, y: 8 });
  const width = Math.max(1, grid.col2X(1));
  const height = Math.max(1, grid.row2Y(1));
  const x = Math.max(0, Math.min(position.x, window.innerWidth - width));
  const y = Math.max(0, Math.min(position.y, window.innerHeight - height));

  React.useEffect(() => {
    const onWindowResize = () => move(current => ({ ...current }));
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, []);

  const cell = React.useMemo(() => ({ x, y, width, height }), [x, y, width, height]);
  function hit() {
    const target = document.elementFromPoint(x + width / 2, y + height / 2);
    const browser = page.current;
    return { target, browser: browser?.area.contains(target) ? browser : undefined };
  }

  return { cell, move, page, hit, anchor, setAnchor, ready, setCopies, freeze: !!anchor || copies > 0 };
}

const CursorContext = React.createContext<ReturnType<typeof useCursorState> | null>(null);
export function CursorProvider({ children }: React.PropsWithChildren) {
  const cursor = useCursorState();
  return <CursorContext.Provider value={cursor}>{children}</CursorContext.Provider>;
}

export function useCursor() {
  return React.useContext(CursorContext)!;
}
