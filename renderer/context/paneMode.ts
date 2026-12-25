import React from "react";
import { useApp } from "renderer/context/app";
import { useCursor } from "renderer/context/cursor";
import { useFocus } from "renderer/context/focus";

// "green" while normal mode has the keyboard and the cursor is on the pane.
// Reads the cursor: call it from a component that may re-render on every move.
export function usePaneMode(ref: React.RefObject<HTMLElement | null>, disabled?: boolean) {
  const { active, layers } = useFocus();
  const { browser } = useApp();
  const { cell } = useCursor();
  const [mode, setMode] = React.useState<"green">();
  // A focused page keeps normal mode's input as activeElement; a dialog's normal mode belongs to no pane.
  const normal = !disabled && !!active && active === layers?.normal.current && !active.closest('[role="dialog"]')
    && !browser.groups.some(group => group.tabs.some(tab => tab.focused));

  // Measured after the commit, so that a layout change in the same render is seen.
  React.useLayoutEffect(() => {
    const rect = normal ? ref.current?.getBoundingClientRect() : undefined;
    const x = cell.x + cell.width / 2;
    const y = cell.y + cell.height / 2;
    setMode(rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? "green" : undefined);
  });

  return mode;
}
