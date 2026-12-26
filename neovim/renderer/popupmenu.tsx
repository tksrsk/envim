import React from "react";

import { neovimEvents } from "envim/shared/common/events";
import { useApp } from "envim/shared/renderer/appcontext";
import { useEditor } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";



interface States {
  items: { word: string, kind: string, menu: string }[];
  selected: number;
  row: number;
  col: number;
  height: number;
  zIndex: number;
}

export function PopupmenuComponent() {
  const { options } = useEditor();
  const { grid } = useApp();
  const { col2X, row2Y } = grid;
  const { active, emit, highlights } = useNeovimWorkspace();
  const [ state, setState ] = React.useState<States>({ items: [], selected: -1, row: 0, col: 0, height: 0, zIndex: 0 });
  const scope: React.RefObject<HTMLDivElement | null> = React.useRef(null);

  React.useEffect(() => {
    emit.on(neovimEvents.notice.popupmenuShown, onNeovimPopupmenuShown);
    emit.on(neovimEvents.notice.popupmenuSelected, onNeovimPopupmenuSelected);
    emit.on(neovimEvents.notice.popupmenuHidden, onNeovimPopupmenuHidden);

    return () => {
      emit.off(neovimEvents.notice.popupmenuShown, onNeovimPopupmenuShown);
      emit.off(neovimEvents.notice.popupmenuSelected, onNeovimPopupmenuSelected);
      emit.off(neovimEvents.notice.popupmenuHidden, onNeovimPopupmenuHidden);
    };
  }, [emit]);

  React.useLayoutEffect(() => {
    const popup = scope.current;
    const grid = popup?.parentElement;
    if (!active || !popup || !grid) return;

    let previousBounds: number[] | undefined;

    function reportBounds(popup: HTMLDivElement, grid: HTMLElement) {
      const rect = popup.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const origin = grid.getBoundingClientRect();
      const bounds = [
        rect.width / col2X(1),
        rect.height / row2Y(1),
        (rect.top - origin.top) / row2Y(1),
        (rect.left - origin.left) / col2X(1),
      ];
      if (bounds.every((value, i) => value === previousBounds?.[i])) return;

      previousBounds = bounds;
      void emit.send(neovimEvents.request.apiCall, "nvim_ui_pum_set_bounds", bounds);
    }

    reportBounds(popup, grid);
    const observer = new ResizeObserver(() => reportBounds(popup, grid));
    observer.observe(popup, { box: "border-box" });
    return () => observer.disconnect();
  }, [active, emit, grid, options.ext_popupmenu, state.items, state.row, state.col, state.height]);

  React.useLayoutEffect(() => {
    const popup = scope.current;
    const selected = popup?.children.item(state.selected) as HTMLElement | null | undefined;
    if (!popup || !selected) return;

    const top = selected.offsetTop;
    const bottom = top + selected.offsetHeight;
    if (top < popup.scrollTop) {
      popup.scrollTop = top;
    } else if (bottom > popup.scrollTop + popup.clientHeight) {
      popup.scrollTop = bottom - popup.clientHeight;
    }
  }, [options.ext_popupmenu, state.items, state.selected]);

  function onNeovimPopupmenuShown(state: States) {
    setState({ ...state, col: Math.max(0, state.col - 1) });
    emit.share(neovimEvents.local.dragChanged, -1);
  }

  function onNeovimPopupmenuSelected(selected: number) {
    setState(state => ({ ...state, selected }));
  }

  function onNeovimPopupmenuHidden() {
    setState(state => ({ ...state, items: [] }));
    emit.share(neovimEvents.local.dragChanged, "");
  }

  function getKindStyle(kind: string) {
    const color = ["red", "green", "cyan", "violet", "yellow", "orange"][kind.charCodeAt(0) % 6];

    return { color: `var(--mantine-color-${color}-text)`, background: `var(--mantine-color-${color}-light)` };
  }

  const { background, color } = highlights.style("0");

  return options.ext_popupmenu && state.height > 0 && state.items.length > 0 && (
    <div ref={scope} className="envim-pum" style={{
      left: col2X(state.col),
      top: row2Y(state.row),
      maxWidth: `calc(100% - ${col2X(state.col)}px)`,
      height: row2Y(state.height),
      zIndex: state.zIndex,
      background,
      color,
    }}>
      {state.items.map(({ word, kind, menu }, i) => {
        const label = [kind.trim(), menu.trim()].filter(Boolean).join(" ");

        return (
          <div className="envim-pum-item" data-selected={state.selected === i || undefined}
            style={{ height: row2Y(1), paddingInlineStart: col2X(1) }}
            onClick={() => void emit.send(neovimEvents.request.apiCall, "nvim_select_popupmenu_item", [i, true, false, {}])}
            key={i}>
            <span className="envim-pum-word">{word}</span>
            {label && <span className="envim-pum-kind" style={getKindStyle(label)}>{label}</span>}
          </div>
        );
      })}
    </div>
  );
}
