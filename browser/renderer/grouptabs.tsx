import React from "react";
import { ActionIcon, Box, Center, Group, Loader, Stack } from "@mantine/core";

import { browserEvents } from "envim/shared/common/events";
import type { IBrowserGroup, IBrowserState, IBrowserTab } from "envim/shared/common/types/browser";
import { useApp } from "envim/shared/renderer/appcontext";
import { Emit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";
import { BrowserPaneComponent } from "envim/browser/renderer/pane";

export const draggingTab: { current?: { tabId: number; groupId: string } } = {};

export function selectedTab({ groups, selected }: IBrowserState) {
  for (const group of groups) {
    const tab = group.tabs.find(tab => tab.id === selected);
    if (tab) return { group, tab };
  }
  return undefined;
}

function ThumbnailComponent({ group, tab, selected, area }: { group: IBrowserGroup; tab: IBrowserTab; selected: boolean; area: React.RefObject<HTMLDivElement | null> }) {
  const { sessionId } = useApp();
  const thumbnail = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (selected) thumbnail.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const active = group.active === tab.id;
  const highlight = active ? "var(--mantine-color-violet-filled)" : selected ? "var(--mantine-primary-color-filled)" : undefined;
  const [image, setImage] = React.useState<string>();

  React.useEffect(() => {
    if (tab.loading || selected) return;

    let status: "idle" | "capturing" | "disposed" = "idle";
    const capture = () => {
      if (status !== "idle") return;
      const rect = area.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      const { x, y, width, height } = rect;
      status = "capturing";
      void Emit.send(browserEvents.request.snapshotTake, tab.id, { x, y, width, height }, "thumbnail")
        .then(image => { if (status === "capturing" && image) setImage(image); })
        .catch(() => {})
        .finally(() => { if (status === "capturing") status = "idle"; });
    };
    capture();
    const timer = active ? setInterval(capture, 3000) : undefined;
    return () => {
      status = "disposed";
      clearInterval(timer);
    };
  }, [area, tab.id, tab.url, tab.title, tab.loading, active, selected]);

  return (
    <Box ref={thumbnail} role="tab" aria-selected={selected} aria-label={tab.title || tab.url}
      tabIndex={selected ? 0 : -1} onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      pos="relative" h={104} title={tab.title || tab.url} onClick={() => void Emit.send(browserEvents.request.tabSelect, "tab", tab.id)}
      draggable={!group.sessionId || (group.sessionId === sessionId && !active)}
      onDragStart={() => { draggingTab.current = { tabId: tab.id, groupId: group.id }; }}
      onDragEnd={() => { draggingTab.current = undefined; }}
      style={{ flexShrink: 0, cursor: "pointer", overflow: "hidden", borderRadius: 6,
        border: `1px solid ${highlight ?? "var(--mantine-color-default-border)"}`,
        backgroundColor: "var(--mantine-color-body)",
        backgroundImage: selected ? "linear-gradient(var(--mantine-primary-color-light), var(--mantine-primary-color-light))" : undefined,
        boxShadow: highlight ? `0 0 0 1px ${highlight}` : undefined }}>
      {selected
        ? <Center h="100%" fz={24} c="var(--mantine-primary-color-light-color)" role="img" aria-label="Viewing"><i aria-hidden="true">󰈈</i></Center>
        : image
          ? <img src={image} alt="" draggable={false} style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", objectPosition: "top" }} />
          : <Center h="100%"><Loader size="sm" type="dots" /></Center>}
      {group.sessionId && <ActionIcon color="violet" pos="absolute" top={4} right={4} title="Stop sharing with the agent" disabled={active || group.sessionId !== sessionId}
        onClick={e => { e.stopPropagation(); void Emit.send(browserEvents.request.shareToggle, tab.id, false); }}><i>{uiIcons.agent}</i></ActionIcon>}
    </Box>
  );
}

export function GroupTabsComponent({ group, tab }: { group: IBrowserGroup; tab: IBrowserTab }) {
  const { sessionId } = useApp();
  const area = React.useRef<HTMLDivElement>(null);

  return (
    <Group gap={0} wrap="nowrap" pos="absolute" inset={0} align="stretch">
      <Stack className="browser-background" data-shared={group.sessionId ? group.sessionId === sessionId ? "current" : "other" : undefined} role="tablist" aria-label="Group tabs" aria-orientation="vertical"
        onKeyDown={event => {
          if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
          const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
          const index = tabs.indexOf(event.target as HTMLElement);
          if (index < 0) return;
          event.preventDefault();
          const next = tabs[(index + (event.key === "ArrowUp" ? -1 : 1) + tabs.length) % tabs.length];
          next.focus();
          next.click();
        }} gap={8} p={8} w={180} style={{ flexShrink: 0, overflowY: "auto", borderRight: "1px solid var(--mantine-color-default-border)" }}>
        {group.tabs.map(item => (
          <ThumbnailComponent key={item.id} group={group} tab={item} selected={item.id === tab.id} area={area} />
        ))}
      </Stack>
      <Box ref={area} pos="relative" style={{ flex: 1, minWidth: 0 }}>
        <BrowserPaneComponent key={tab.id} group={group} tab={tab} />
      </Box>
    </Group>
  );
}
