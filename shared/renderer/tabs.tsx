import React from "react";
import { ActionIcon, Box, CloseButton, Group, Text } from "@mantine/core";

import type { IBrowserDropSide } from "envim/shared/common/types/browser";
import { uiIcons } from "envim/shared/renderer/icons";

export interface ITabItem {
  key: React.Key;
  tabId?: number;
  active?: boolean;
  badge?: React.ReactNode;
  color?: string;
  font: string;
  glyph?: React.ReactNode;
  shared?: "current" | "other";
  text: string;
  title?: string;
  onClick: React.MouseEventHandler;
  onClose?: React.MouseEventHandler;
}

export interface ITabDrop {
  accepts: (from: number | undefined, to: number, side: IBrowserDropSide) => boolean;
  drop: (from: number | undefined, to: number, side: IBrowserDropSide) => void;
}

export function TabsComponent({ items, onMove, onAdd, drop }: { items: ITabItem[]; onMove: (from: number, to: number) => void; onAdd: () => void; drop?: ITabDrop }) {
  const dragging = React.useRef(-1);
  const [target, setTarget] = React.useState<{ index: number; side: IBrowserDropSide }>();

  function sideAt(event: React.DragEvent<HTMLElement>, index: number): IBrowserDropSide | undefined {
    const from = dragging.current < 0 ? undefined : dragging.current;
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - left) / width;
    if (x > 0.25 && x < 0.75 && drop?.accepts(from, index, "join")) return "join";
    const side = x < 0.5 ? "before" : "after";
    if (from === undefined) return drop?.accepts(from, index, side) ? side : undefined;
    const to = index + (side === "after" ? 1 : 0);
    return (to > from ? to - 1 : to) === from ? undefined : side;
  }

  function onDragOver(event: React.DragEvent<HTMLElement>, index: number) {
    const side = sideAt(event, index);
    if (side) event.preventDefault();
    if (target?.index !== index || target.side !== side) setTarget(side && { index, side });
  }

  function onDrop(event: React.DragEvent<HTMLElement>, index: number) {
    const from = dragging.current < 0 ? undefined : dragging.current;
    const side = sideAt(event, index);
    setTarget(undefined);
    if (!side) return;
    if (from === undefined || side === "join") return drop?.drop(from, index, side);
    const to = index + (side === "after" ? 1 : 0);
    onMove(from, to > from ? to - 1 : to);
  }

  return (
    <>
      <div style={{ display: "flex", minWidth: 0, overflowX: "auto", overflowY: "hidden" }}>
        {items.map(({ key, tabId, active, badge, color, font, glyph, shared, text, title, onClick, onClose }, i) => (
          <div key={key} title={title} onClick={onClick} className="animate fade-in hover workspace-tab" data-active={active || undefined} data-shared={shared} draggable
            data-drop={target?.index === i ? target.side : undefined}
            data-testid="workspace-tab" data-tab-id={onClose ? tabId : undefined}
            onDragStart={() => { dragging.current = i; }}
            onDragOver={event => onDragOver(event, i)}
            onDragLeave={() => setTarget(undefined)}
            onDragEnd={() => { dragging.current = -1; setTarget(undefined); }}
            onDrop={event => onDrop(event, i)}>
            <Group gap={4} wrap="nowrap" px={4} miw={0}>{glyph ?? <Box component="i" c={color}>{font}</Box>}<Text component="span" inherit truncate>{text}</Text>{badge}</Group>
            {onClose && <CloseButton data-testid="workspace-tab-close" className="contents workspace-tab-close" onClick={onClose} />}
          </div>
        ))}
      </div>
      <ActionIcon color="green" onClick={onAdd}><i>{uiIcons.add}</i></ActionIcon>
    </>
  );
}
