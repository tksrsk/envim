import React from "react";
import { useApp } from "envim/shared/renderer/appcontext";
import { useCursor } from "envim/navigation/renderer/cursor";
import { useFocus } from "envim/navigation/renderer/focus";

export function usePaneMode(ref: React.RefObject<HTMLElement | null>, disabled?: boolean) {
  const { active, layers } = useFocus();
  const { browser } = useApp();
  const { cell } = useCursor();
  const [mode, setMode] = React.useState<"green">();
  const normal = !disabled && !!active && active === layers?.normal.current && !active.closest('[role="dialog"]')
    && !browser.groups.some(group => group.tabs.some(tab => tab.focused));

  React.useLayoutEffect(() => {
    const rect = normal ? ref.current?.getBoundingClientRect() : undefined;
    const x = cell.x + cell.width / 2;
    const y = cell.y + cell.height / 2;
    setMode(rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? "green" : undefined);
  });

  return mode;
}
