import React from "react";
import { createPortal } from "react-dom";
import { navigationEvents, neovimEvents } from "envim/shared/common/events";
import { useApp } from "envim/shared/renderer/appcontext";
import { useFocus } from "envim/navigation/renderer/focus";
import { useCursor } from "envim/navigation/renderer/cursor";
import { keyAction } from "envim/navigation/renderer/keymap";
import { paneHandler, type Context } from "envim/navigation/renderer/panes";
import { WorkspaceEmit } from "envim/shared/renderer/emit";
import { onDomEvent } from "envim/shared/renderer/domevent";

interface Props {
  input: React.RefObject<HTMLInputElement | null>;
  dialogSlot?: HTMLElement;
}

export function NormalModeComponent({ input, dialogSlot }: Props) {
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
    return onDomEvent(document, navigationEvents.dom.hintTargeted, ({ x, y }) => {
      move({ x: x - cell.width / 2, y: y - cell.height / 2 });
    });
  }, [move, cell.width, cell.height]);

  const overlay = window.envimIPC.overlay;
  React.useLayoutEffect(() => {
    overlay({ cursor: active ? cell : null });
  }, [active, cell, overlay]);
  React.useEffect(() => () => overlay({ cursor: null }), [overlay]);

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if (dialogSlot && (event.key === "Tab" || event.key === "Escape")) return;
    const action = keyAction(event.nativeEvent);
    const dialog = dialogSlot?.closest<HTMLElement>('[role="dialog"]');
    const context: Context = {
      key: event.key, cell, target: hit().target, layers, page: page.current, dialog, move,
      neovim: (winid, command) => void new WorkspaceEmit(workspaceId).send(neovimEvents.request.functionCall, "win_execute", [winid, command]),
    };
    const run = action && paneHandler(action, context);
    if (action !== null && !run && (event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    run?.(context);
  }

  const receiver = (
    <input ref={input} readOnly tabIndex={-1} aria-label="Envim normal mode" className="envim-normal"
      data-autofocus={dialogSlot ? true : undefined}
      onFocus={() => setActive(true)} onBlur={() => setActive(false)} onKeyDown={onKeyDown}
      style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
  );
  return dialogSlot ? createPortal(receiver, dialogSlot) : receiver;
}
