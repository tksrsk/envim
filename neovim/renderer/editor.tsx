import React from "react";

import { neovimEvents, withId } from "envim/shared/common/events";
import type { ISetting } from "envim/shared/common/setting";
import { ICell, IScroll, IBuffer } from "envim/shared/common/types/neovim";

import { useApp } from "envim/shared/renderer/appcontext";
import { useEditor } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";

import { registerWindowHint } from "envim/navigation/renderer/uihints";
import { uiIcons } from "envim/shared/renderer/icons";

import { ActionIcon, Menu } from "@mantine/core";
import { MenuComponent, SubMenuComponent, MenuItemComponent } from "envim/shared/renderer/menu";

interface Props {
  editorInput?: React.RefObject<HTMLInputElement | null>;
  font: ISetting["font"];
  gid: number;
  revision: number;
  winid: number;
  focusable: boolean;
  focus: boolean;
  shadow: boolean;
  type: "normal" | "floating" | "external";
  style: {
    zIndex: number;
    width: number;
    height: number;
    transform: string;
    visibility: "visible" | "hidden";
  };
}

interface States {
  bufs: IBuffer[];
  nomouse: boolean;
  dragging: boolean;
  hidden: boolean;
}

const moves = [
  { font: "󱂪", label: "Move to left", command: "wincmd H" },
  { font: "󱂫", label: "Move to right", command: "wincmd L" },
  { font: "󱔓", label: "Move to top", command: "wincmd K" },
  { font: "󱂩", label: "Move to bottom", command: "wincmd J" },
];

export function EditorComponent(props: Props) {
  const { busy, options, mode, bufs, drag } = useEditor();
  const { emit, canvas: canvasApi, active } = useNeovimWorkspace();
  const [state, setState] = React.useState<States>({ bufs, nomouse: drag !== "" && drag !== props.gid, dragging: false, hidden: false });
  const canvas: React.RefObject<HTMLCanvasElement | null> = React.useRef<HTMLCanvasElement>(null);
  const timer: React.RefObject<number> = React.useRef(0);
  const pointer: React.RefObject<{ row: number; col: number }> = React.useRef({ row: 0, col: 0 });
  const dragging: React.RefObject<{ x: number; y: number }> = React.useRef({ x: 0, y: 0 });
  const delta: React.RefObject<{ x: number; y: number }> = React.useRef({ x: 0, y: 0 });
  const { font } = props;
  const { scale } = font;
  const { grid: { x2Col, y2Row } } = useApp();
  const visible = active && props.style.visibility === "visible";
  const { editorInput, winid } = props;
  const selectable = visible && props.focusable && props.gid !== 1 && winid > 0 && !state.hidden;
  const windowHint = React.useCallback((element: HTMLDivElement | null) => {
    if (!element || !editorInput || !selectable) return;
    return registerWindowHint(element, editorInput, () =>
      emit.send(neovimEvents.request.functionCall, "win_gotoid", [winid]) as Promise<number>);
  }, [editorInput, selectable, emit, winid]);

  React.useLayoutEffect(() => {
    if (!visible || !canvas.current) return;

    canvasApi.create(props.gid, canvas.current, props.type === "normal", font);
    const onNeovimGridCleared = () => canvasApi.clear(props.gid);
    emit.on(withId(neovimEvents.notice.gridCleared, props.gid), onNeovimGridCleared);
    emit.on(withId(neovimEvents.notice.gridFlushed, props.gid), onNeovimGridFlushed);

    return () => {
      clearInterval(timer.current);
      canvasApi.delete(props.gid);
      emit.off(withId(neovimEvents.notice.gridCleared, props.gid), onNeovimGridCleared);
      emit.off(withId(neovimEvents.notice.gridFlushed, props.gid), onNeovimGridFlushed);
    };
  }, [emit, canvasApi, visible, props.gid]);

  React.useEffect(() => () => canvasApi.forget(props.gid), [canvasApi, props.gid]);

  React.useEffect(() => {
    if (!visible) return;

    canvasApi.update(props.gid, props.type === "normal");
    emit.send(neovimEvents.request.gridActivate, props.gid, props.revision);
  }, [emit, canvasApi, visible, props.gid, props.revision, props.type, props.style.width, props.style.height]);

  function runCommand(e: React.MouseEvent, command: string) {
    e.stopPropagation();
    e.preventDefault();

    command && emit.send(neovimEvents.request.functionCall, "win_execute", [props.winid, command]);
  }

  function onMouseEvent(e: React.MouseEvent, action: string, button: string = "") {
    button = button || ["left", "middle", "right"][e.button] || "left";

    const [col, row] = [ x2Col(e.nativeEvent.offsetX), y2Row(e.nativeEvent.offsetY) ];
    const modifier: string[] = [];
    const skip = (button === "move" || action === "drag") && row === pointer.current.row && col === pointer.current.col;
    const gid = props.gid === 1 ? 0 : props.gid;
    const url = (action === "press" || button === "move") ? canvasApi.link(props.gid, row, col) : "";

    e.shiftKey && modifier.push("S");
    e.ctrlKey && modifier.push("C");
    e.altKey && modifier.push("A");

    pointer.current = { row, col };

    if (url && action === "press") {
      const href = url.replace(/^\//, "file:///")
      if (href.match(/^\w+:/)) window.location.href = href;
    }
    if (!skip && button === "move") {
      (e.currentTarget as HTMLElement).style.cursor = url ? "pointer" : "";
    }

    skip || emit.send(neovimEvents.request.mouseSend, gid, button, action, modifier.join("-"), row, col);
  }

  function onMouseDown(e: React.MouseEvent) {
    if (visible && editorInput?.current) {
      e.preventDefault();
      editorInput.current.focus({ preventScroll: true });
    }
    clearTimeout(timer.current);

    timer.current = +setTimeout(() => {
      emit.share(neovimEvents.local.dragChanged, props.gid);
    });

    onMouseEvent(e, "press");
  }

  function onMouseMove(e: React.MouseEvent) {
    if (!(drag || options.mousemoveevent) || busy || mode?.short_name === "i") return;

    onMouseEvent(e, "drag", drag ? "" : "move");
  }

  function onMouseUp(e: React.MouseEvent) {
    clearTimeout(timer.current);

    if (drag) {
      emit.share(neovimEvents.local.dragChanged, "");
    }
    onMouseEvent(e, "release");
  }

  function onDragStart(e: React.DragEvent) {
    dragging.current = { x: e.clientX, y: e.clientY };
  }

  function onDragEnd(e: React.DragEvent) {
    const match = props.style.transform.match(/^translate\((\d+)px, (\d+)px\)$/);

    if (match) {
      const offset = { x: +match[1] + e.clientX - dragging.current.x, y: +match[2] + e.clientY - dragging.current.y };
      const resize = {
        width: props.style.width + Math.min(0, offset.x),
        height: props.style.height + Math.min(0, offset.y),
      };

      dragging.current = { x: 0, y: 0 };
      setState(state => ({ ...state, dragging: false }));

      emit.share(neovimEvents.local.dragChanged, "");
      emit.send(neovimEvents.request.windowMove, props.gid, x2Col(Math.max(0, offset.x)), y2Row(Math.max(0, offset.y)));
      emit.send(neovimEvents.request.gridResize, props.gid, Math.max(x2Col(resize.width), 18), y2Row(resize.height));
    }
  }

  function onWheel(e: React.WheelEvent) {
    delta.current.x = delta.current.x * e.deltaX >= 0 ? delta.current.x + e.deltaX : 0;
    delta.current.y = delta.current.y * e.deltaY >= 0 ? delta.current.y + e.deltaY : 0;

    const direction = Math.abs(delta.current.x) < Math.abs(delta.current.y) ? "y" : "x";
    const limit = Math.abs(direction === "x" ? x2Col(delta.current.x) : y2Row(delta.current.y));
    const action = {x: e.deltaX < 0 ? "left" : "right", y: e.deltaY < 0 ? "up" : "down"}[direction];

    for (let i = 0; i < limit; i++) {
      delta.current = { x: 0, y: 0 };
      onMouseEvent(e, action, "wheel");
    }
  }

  function onNeovimGridFlushed(flush: { cells: ICell[], scroll?: IScroll }[]) {
    flush.forEach(({ cells, scroll }) => canvasApi.push(props.gid, cells, scroll));
  }

  function onExtWindowOpen(e: React.MouseEvent) {
    const width = x2Col(props.style.width);
    const height = y2Row(props.style.height);

    runCommand(e, `call nvim_win_set_config(0, { "width": ${width}, "height": ${height}, "external": 1 })`);
  }

  function onExtWindowDrag(e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();

    setState(state => ({ ...state, dragging: true }));
    emit.share(neovimEvents.local.dragChanged, props.gid);
  }

  function onExtWindowToggle(e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();

    setState(state => ({ ...state, hidden: !state.hidden }));
  }

  React.useEffect(() => {
    const nomouse = ["", props.gid].indexOf(drag) < 0;

    setState(state => ({ ...state, nomouse, dragging: drag === "" ? false : state.dragging }));
  }, [drag === "" || drag === props.gid]);

  React.useEffect(() => {
    setState(state => ({ ...state, bufs }));
  }, [bufs]);

  function renderMoves() {
    return (
      <SubMenuComponent label="Move">
        { moves.map(({ font, label, command }) => (
          <MenuItemComponent key={command} leftSection={<i>{font}</i>} onClick={e => runCommand(e, command)}>{ label }</MenuItemComponent>
        )) }
      </SubMenuComponent>
    );
  }

  function renderWindowMenu() {
    return props.type === "normal" ? (
      <>
        <SubMenuComponent label="Buffers">
          { state.bufs.map(({ name, buffer, active }, i) => (
            <MenuItemComponent active={active} title={name} onClick={e => runCommand(e, `buffer ${buffer}`)} key={i}>
              { name.replace(/.*\//, "…/") }
            </MenuItemComponent>
          )) }
        </SubMenuComponent>
        <Menu.Divider />
        <MenuItemComponent leftSection={<i></i>} onClick={e => runCommand(e, "enew")}>New buffer</MenuItemComponent>
        <MenuItemComponent leftSection={<i></i>} onClick={e => runCommand(e, "vsplit")}>Split vertically</MenuItemComponent>
        <MenuItemComponent leftSection={<i></i>} onClick={e => runCommand(e, "split")}>Split horizontally</MenuItemComponent>
        { renderMoves() }
        <MenuItemComponent leftSection={<i>󰉡</i>} onClick={e => runCommand(e, "wincmd =")}>Equalize sizes</MenuItemComponent>
        <MenuItemComponent leftSection={<i>󰶭</i>} onClick={onExtWindowOpen}>Open as external window</MenuItemComponent>
        <Menu.Divider />
        <MenuItemComponent leftSection={<i>{uiIcons.save}</i>} onClick={e => runCommand(e, "write")}>Save</MenuItemComponent>
      </>
    ) : (
      <>
        <MenuItemComponent leftSection={<i>{state.hidden ? "" : ""}</i>} onClick={onExtWindowToggle}>{ state.hidden ? "Show" : "Hide" }</MenuItemComponent>
        { !state.hidden && <MenuItemComponent active={state.dragging} leftSection={<i>󰮐</i>} onClick={onExtWindowDrag}>Drag to move</MenuItemComponent> }
        { !state.hidden && renderMoves() }
      </>
    );
  }

  return (
    <div ref={windowHint} className="animate fade-in envim-grid" data-winid={props.gid !== 1 && winid > 0 ? winid : undefined} data-nomouse={state.nomouse || undefined} data-shadow={(props.shadow && !state.hidden) || undefined}
      style={{ ...props.style, ...(state.hidden ? { height: 0 } : {}) }} draggable={state.dragging}
      onMouseDown={state.dragging ? undefined : onMouseDown}
      onMouseMove={state.dragging ? undefined : onMouseMove}
      onMouseUp={state.dragging ? undefined : onMouseUp}
      onWheel={state.dragging ? undefined : onWheel}
      onDragStart={state.dragging ? onDragStart : undefined}
      onDragEnd={state.dragging ? onDragEnd : undefined}
    >
      <div className="envim-grid-canvas">
        { visible && <canvas width={props.style.width * scale} height={props.style.height * scale} ref={canvas} /> }
      </div>
      { props.gid === 1 || !props.focusable ? null : (
        <>
          <div className="envim-grid-fab" data-hidden={state.hidden || undefined} onMouseDown={e => runCommand(e, "")}>
            <MenuComponent label={() => (
              <ActionIcon variant={state.hidden ? "filled" : "subtle"} color={state.hidden ? "orange" : "gray"} radius="xl" data-hint-key="w" title="Window">
                <i></i>
              </ActionIcon>
            )}>
              { renderWindowMenu() }
              <Menu.Divider />
              <MenuItemComponent color="red" leftSection={<i>{uiIcons.close}</i>} onClick={e => runCommand(e, "confirm quit")}>Close</MenuItemComponent>
            </MenuComponent>
          </div>
        </>
      )}
    </div>
  );
}
