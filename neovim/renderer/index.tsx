import React from "react";

import { neovimEvents } from "envim/shared/common/events";
import { IWindow, IHighlight } from "envim/shared/common/types/neovim";

import { EditorProvider } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";
import { FocusProvider } from "envim/navigation/renderer/focus";
import { usePaneMode } from "envim/navigation/renderer/panemode";

import { useApp } from "envim/shared/renderer/appcontext";

import { NeovimTablineComponent } from "envim/neovim/renderer/tabline";
import { EditorComponent } from "envim/neovim/renderer/editor";
import { MessagesComponent } from "envim/neovim/renderer/messages";
import { CmdlineComponent } from "envim/neovim/renderer/cmdline";
import { PopupmenuComponent } from "envim/neovim/renderer/popupmenu";
import { AcpComponent } from "envim/acp/renderer/panel";
import { InputComponent } from "envim/neovim/renderer/input";
import { FormHostComponent } from "envim/shared/renderer/form";

interface Props {
  main: { width: number; height: number; };
}

interface States {
  grids: { [k: number]: {
    gid: number;
    revision: number;
    winid: number;
    order: number;
    focusable: boolean;
    focus: boolean
    shadow: boolean;
    type: "normal" | "floating" | "external";
    style: {
      zIndex: number;
      width: number;
      height: number;
      transform: string;
      visibility: "visible" | "hidden";
    };
  }};
}


const styles: { [k: string]: React.CSSProperties } = {
  // Hidden behind the browser but still focusable, so Neovim prompts (input()) keep working.
  backstage: { position: "absolute", opacity: 0, pointerEvents: "none" },
  offscreen: { position: "fixed", top: 0, left: "-200vw" },
};

function EditorModeComponent({ frame, disabled }: { frame: React.RefObject<HTMLDivElement | null>; disabled: boolean }) {
  const mode = usePaneMode(frame, disabled);

  React.useLayoutEffect(() => {
    const element = frame.current;
    if (!element || !mode) return;
    element.setAttribute("data-mode", mode);
    return () => element.removeAttribute("data-mode");
  }, [frame, mode]);

  return null;
}

export function NeovimComponent(props: Props) {
  const [state, setState] = React.useState<States>({ grids: {} });
  const { active, emit, highlights } = useNeovimWorkspace();
  const { setting: { font, options }, grid, mode, acp: { visible: acpVisible }, updateApp } = useApp();
  const { col2X, row2Y, x2Col, y2Row } = grid;
  const acp = { width: acpVisible ? 400 : 0, height: props.main.height };
  const editor = { width: col2X(x2Col(props.main.width - acp.width - 8)), height: row2Y(y2Row(props.main.height - 8)) };
  const timer: React.RefObject<number> = React.useRef<number>(0);
  const editorInput = React.useRef<HTMLInputElement>(null);
  const frame = React.useRef<HTMLDivElement>(null);
  const browser = mode === "browser";

  React.useEffect(() => {
    highlights.setHighlight("0", true, {  });
    emit.on(neovimEvents.notice.highlightChanged, onNeovimHighlightChanged);
    emit.on(neovimEvents.notice.windowUpdated, onNeovimWindowUpdated);
    emit.send(neovimEvents.request.uiAttach, x2Col(editor.width), y2Row(editor.height), options);

    return () => {
      emit.off(neovimEvents.notice.highlightChanged, onNeovimHighlightChanged);
      emit.off(neovimEvents.notice.windowUpdated, onNeovimWindowUpdated);
    };
  }, []);

  React.useEffect(() => {
    emit.send(neovimEvents.request.gridResize, 0, x2Col(editor.width), y2Row(editor.height));
  }, [editor.width, editor.height]);

  function onEditorFocus() {
    editorInput.current?.focus();
    updateApp(app => app.mode === "editor" ? app : { ...app, mode: "editor" });
  }

  function onNeovimHighlightChanged(hls: {id: string, ui: boolean, hl: IHighlight}[]) {
    hls.forEach(({id, ui, hl}) => {
      highlights.setHighlight(id, ui, hl);
    });
  }

  function onNeovimWindowUpdated(wins: IWindow[]) {
    setState(({ grids, ...state }) => {
      const nextOrder = Object.values(grids).reduce((order, grid) => Math.max(order, grid.order), 1);
      const refresh = wins.reverse().filter(({ gid, revision, winid, x, y, width, height, zIndex, focusable, focus, shadow, type, status }, i) => {
        const curr = grids[gid]?.style;
        const order = grids[gid]?.order || i + nextOrder;
        const next = {
          zIndex: (status === "show" ? zIndex : -1) + +focus ,
          width: col2X(width),
          height: row2Y(height),
          transform: `translate(${col2X(x)}px, ${row2Y(y)}px)`,
          visibility: status === "show" ? "visible" : "hidden" as "visible" | "hidden",
        };

        if (status === "delete") {
          delete(grids[gid]);
        } else if (grids[gid]?.revision !== revision || grids[gid]?.winid !== winid || grids[gid]?.focusable !== focusable || JSON.stringify(curr) !== JSON.stringify(next)) {
          grids[gid] = { gid, revision, winid, order, focusable, focus, shadow, type, style: next };
        }

        return type === "normal" && curr && (curr.visibility !== next.visibility || curr.width !== next.width || curr.height !== next.height);
      }).length > 0;

      clearTimeout(timer.current);
      timer.current = refresh ? +setTimeout(() => emit.send(neovimEvents.request.commandRun, "mode"), 100) : 0;

      return { ...state, grids };
    });
  }

  function onMouseUp() {
    emit.share(neovimEvents.local.dragChanged, "");
  }

  return (
    <FocusProvider targets={[editorInput]} layer={active && !browser ? "primary" : undefined}>
      <EditorProvider>
        <div style={active ? undefined : styles.offscreen} inert={!active} onMouseUp={onMouseUp}>
          <NeovimTablineComponent onFocusEditor={onEditorFocus} />
          <div className="envim-main" style={props.main}>
            <div className="envim-row">
              <div className="envim-row envim-workspace" style={{
                "--envim-editor-font-size": `${font.size}px`,
                "--envim-editor-line-height": `${font.height}px`,
              } as React.CSSProperties}>
                <div ref={frame} className="envim-row envim-frame" style={{ ...editor, zIndex: 0, ...(browser ? styles.backstage : {}) }}>
                  { Object.values(state.grids).sort((a, b) => a.order - b.order).map(grid => (
                    <EditorComponent key={grid.gid} {...grid} font={font} editorInput={browser ? undefined : editorInput} />
                  )) }
                  <PopupmenuComponent />
                  <InputComponent input={editorInput} />
                  <EditorModeComponent frame={frame} disabled={browser || !active} />
                </div>
                <CmdlineComponent />
                <MessagesComponent />
              </div>
              <div className="envim-row" style={{ ...acp, overflow: "hidden" }}>
                <AcpComponent />
              </div>
            </div>
          </div>
        </div>
        <FormHostComponent active={active} emit={emit} />
      </EditorProvider>
    </FocusProvider>
  );
}
