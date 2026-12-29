import React from "react";
import { createPortal, flushSync } from "react-dom";
import { appEvents, browserEvents, navigationEvents, neovimEvents } from "envim/shared/common/events";
import { useApp } from "envim/shared/renderer/appcontext";
import { useFocus } from "envim/navigation/renderer/focus";
import { useCursor } from "envim/navigation/renderer/cursor";
import { keyAction } from "envim/navigation/renderer/keymap";
import { paneHandler, selectionRect, type Context } from "envim/navigation/renderer/panes";
import { Emit, WorkspaceEmit } from "envim/shared/renderer/emit";
import { onDomEvent } from "envim/shared/renderer/domevent";

interface Props {
  input: React.RefObject<HTMLInputElement | null>;
  dialogSlot?: HTMLElement;
}

export function NormalModeComponent({ input, dialogSlot }: Props) {
  const { layers } = useFocus();
  const { workspaceId, mode } = useApp();
  const { cell, move, page, hit, anchor, setAnchor, ready, setCopies } = useCursor();
  const [active, setActive] = React.useState(false);
  const held = React.useRef("");
  const closing = React.useRef(false);

  React.useEffect(() => {
    // Keyboard repeats follow focus. Never type the triggering key into the new prompt.
    function guard(event: KeyboardEvent) {
      if (!held.current || (event.code || event.key) !== held.current) return;
      if (event.type === "keyup" || !event.repeat) held.current = "";
      else {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
    window.addEventListener("keydown", guard, true);
    window.addEventListener("keyup", guard, true);
    return () => {
      window.removeEventListener("keydown", guard, true);
      window.removeEventListener("keyup", guard, true);
    };
  }, []);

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

  const copying = React.useRef<typeof anchor>(undefined);
  const selection = anchor && selectionRect(anchor, cell, window.innerWidth, window.innerHeight);
  React.useLayoutEffect(() => {
    overlay({ selection: selection ?? null });
  }, [anchor, cell, overlay]);
  React.useLayoutEffect(() => {
    if (!anchor) return;
    const cancel = () => setAnchor(undefined);
    window.addEventListener("blur", cancel);
    return () => {
      copying.current = undefined;
      window.removeEventListener("blur", cancel);
      overlay({ selection: null });
    };
  }, [anchor, overlay, setAnchor]);

  function select(line: boolean) {
    setAnchor(anchor?.line === line ? undefined : { x: cell.x, y: cell.y, line });
  }

  async function copySelection() {
    if (!selection || copying.current) return;
    copying.current = anchor;
    try {
      const pending = ready.current;
      if (pending && (!await pending || ready.current !== pending)) return;
      if (copying.current !== anchor) return;
      // Keep the painted image alive across an immediate Escape or blur after IPC dispatch.
      flushSync(() => setCopies(count => count + 1));
      try {
        if (!await Emit.send(appEvents.request.selectionCopy, selection)) console.error("Selection image unavailable");
      } finally {
        setCopies(count => count - 1);
      }
    } catch (error) {
      console.error("Selection copy failed", error);
    } finally {
      if (copying.current === anchor) copying.current = undefined;
      setAnchor(current => current === anchor ? undefined : current);
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.altKey) return;
    if (dialogSlot && (event.key === "Tab" || (!anchor && event.key === "Escape"))) return;
    const action = keyAction(event.nativeEvent);
    if (anchor && action !== "move") {
      event.preventDefault();
      event.stopPropagation();
      if (action === "escape") setAnchor(undefined);
      else if (action === "pick") {
        const browser = !dialogSlot && hit().browser;
        if (browser && browser.shared && event.key === "v") {
          setAnchor(undefined);
          browser.pick(false);
        } else select(event.key === "V");
      }
      else if (action === "copy" && event.key === "y") void copySelection();
      return;
    }
    const dialog = dialogSlot?.closest<HTMLElement>('[role="dialog"]');
    const target = hit().target;
    const context: Context = {
      key: event.key, select, cell, target, layers, page: page.current, dialog, move,
      neovim: (winid, command) => void new WorkspaceEmit(workspaceId).send(neovimEvents.request.functionCall, "win_execute", [winid, command]),
      editorAction: async (key, winid, tabId) => {
        const editor = layers?.primary?.current;
        if (event.repeat || !editor || closing.current) return;
        closing.current = key === "q";
        held.current = event.code || key;
        // Give Neovim the keyboard before sending the request: confirm tabclose can block for a reply.
        editor.focus({ preventScroll: true });
        let keepFocus = false;
        try {
          const emit = new WorkspaceEmit(workspaceId);
          keepFocus = await emit.send(neovimEvents.request.inputSend, key, winid, tabId) === "editor";
        } finally {
          closing.current = false;
          if (!keepFocus && document.activeElement === editor) input.current?.focus({ preventScroll: true });
        }
      },
    };
    const heading = action === "close" && !dialogSlot && target?.closest<HTMLElement>(".workspace-tab");
    if (heading) {
      event.preventDefault();
      event.stopPropagation();
      const id = Number(heading.dataset.tabId);
      if (closing.current || !Number.isSafeInteger(id) || id <= 0) return;
      if (mode === "browser") void Emit.send(browserEvents.request.tabClose, id);
      else context.editorAction("q", 0, id);
      return;
    }
    const run = action && paneHandler(action, context);
    if (action !== null && !run && (event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    run?.(context);
  }

  const receiver = (
    <input ref={input} readOnly tabIndex={-1} aria-label="Envim normal mode" className="envim-normal"
      data-autofocus={dialogSlot ? true : undefined}
      data-mantine-stop-propagation={dialogSlot && anchor ? "true" : undefined}
      onFocus={() => setActive(true)} onBlur={() => { setActive(false); setAnchor(undefined); }} onKeyDown={onKeyDown}
      style={{ position: "fixed", width: 1, height: 1, opacity: 0, pointerEvents: "none" }} />
  );
  return dialogSlot ? createPortal(receiver, dialogSlot) : receiver;
}
