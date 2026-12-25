import React from "react";
import { createPortal } from "react-dom";
import { useApp } from "renderer/context/app";
import { useFocus } from "renderer/context/focus";
import { useCursor } from "renderer/context/cursor";
import { keyAction } from "renderer/normal/keymap";
import { paneHandler, type Context } from "renderer/normal/panes";
import { WorkspaceEmit } from "renderer/utils/emit";

interface Props {
  input: React.RefObject<HTMLInputElement | null>;
  dialogSlot?: HTMLElement;
}

export function NormalMode({ input, dialogSlot }: Props) {
  const { layers } = useFocus();
  const { workspaceId } = useApp();
  const { cell, move, page, hit } = useCursor();
  const [active, setActive] = React.useState(false);

  const previousSlot = React.useRef(dialogSlot);
  React.useLayoutEffect(() => {
    if (previousSlot.current === dialogSlot) return;
    previousSlot.current = dialogSlot;
    input.current?.focus({ preventScroll: true });
  }, [dialogSlot, input]);

  React.useEffect(() => {
    const place = (event: Event) => {
      const { x, y } = (event as CustomEvent<{ x: number; y: number }>).detail;
      move({ x: x - cell.width / 2, y: y - cell.height / 2 });
    };
    document.addEventListener("envim:hint-target", place);
    return () => document.removeEventListener("envim:hint-target", place);
  }, [move, cell.width, cell.height]);

  const overlay = window.envimIPC.overlay;
  React.useLayoutEffect(() => {
    overlay({ cursor: active ? cell : null });
  }, [active, cell, overlay]);
  React.useEffect(() => () => overlay({ cursor: null }), [overlay]);

  function keydown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if (dialogSlot && (event.key === "Tab" || event.key === "Escape")) return;
    const action = keyAction(event.nativeEvent);
    const dialog = dialogSlot?.closest<HTMLElement>('[role="dialog"]');
    const context: Context = {
      key: event.key, cell, target: hit().target, layers, page: page.current, dialog, move,
      neovim: (winid, command) => void new WorkspaceEmit(workspaceId).send("neovim:function", "win_execute", [winid, command]),
    };
    const run = action && paneHandler(action, context);
    // Unused Ctrl / Cmd shortcuts stay with the application.
    if (action !== null && !run && (event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    run?.(context);
  }

  const receiver = (
    <input ref={input} readOnly tabIndex={-1} aria-label="Envim normal mode" className="envim-normal"
      data-autofocus={dialogSlot ? true : undefined}
      onFocus={() => setActive(true)} onBlur={() => setActive(false)} onKeyDown={keydown}
      style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
  );
  return dialogSlot ? createPortal(receiver, dialogSlot) : receiver;
}
