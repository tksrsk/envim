import React from "react";
import { ActionIcon, Box, Group, Stack, Text, ThemeIcon } from "@mantine/core";

import type { IBrowserState, IBrowserTab } from "common/interface";
import { useApp } from "renderer/context/app";
import { Emit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";
import { BrowserPaneComponent } from "renderer/components/browser/pane";

export function browserView({ tabs, selected }: IBrowserState, group: string | undefined, focus: Record<string, number>) {
  const current = tabs.find(tab => tab.id === selected);
  const owner = group !== undefined && tabs.some(tab => tab.owner === group) ? group : current?.owner;
  if (owner === undefined) return { group: owner, tab: current };
  const id = group === undefined ? selected : focus[owner];
  return { group: owner, tab: tabs.find(tab => tab.owner === owner && tab.id === id) };
}

function ThumbnailComponent({ tab, selected, area }: { tab: IBrowserTab; selected: boolean; area: React.RefObject<HTMLDivElement | null> }) {
  const { workspaceId, updateApp } = useApp();
  const [image, setImage] = React.useState<string>();

  React.useEffect(() => {
    let disposed = false;
    const capture = () => {
      const rect = area.current?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      const { x, y, width, height } = rect;
      void Emit.send<string | undefined>("browser:snapshot", tab.id, { x, y, width, height }).then(image => disposed || !image || setImage(image));
    };
    capture();
    const timer = setInterval(capture, 3000);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [tab.id, tab.url, tab.title, tab.loading, tab.active]);

  function focus() {
    const { owner } = tab;
    if (owner) updateApp(app => ({ ...app, browserGroup: owner, browserFocus: { ...app.browserFocus, [owner]: tab.id } }));
  }

  return (
    <Box pos="relative" h={104} title={tab.title || tab.url} onClick={focus}
      style={{ flexShrink: 0, cursor: "pointer", overflow: "hidden", borderRadius: 6, border: "1px solid var(--mantine-color-default-border)",
        ...(tab.active && { borderColor: "var(--mantine-color-violet-filled)", boxShadow: "0 0 0 1px var(--mantine-color-violet-filled)" }) }}>
      {image && <img src={image} alt="" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", objectPosition: "top" }} />}
      {selected && <ThemeIcon size="sm" radius="xl" color="yellow" pos="absolute" top={4} left={4}><i>󰈈</i></ThemeIcon>}
      <ActionIcon color="violet" pos="absolute" top={4} right={4} title="Stop sharing with the agent" disabled={tab.owner !== workspaceId}
        onClick={e => { e.stopPropagation(); void Emit.send("browser:share:toggle", workspaceId, tab.id, false); }}><i>{uiIcons.agent}</i></ActionIcon>
    </Box>
  );
}

export function SharedTabsComponent({ group, tab }: { group: string; tab?: IBrowserTab }) {
  const { browser } = useApp();
  const area = React.useRef<HTMLDivElement>(null);

  return (
    <Group gap={0} wrap="nowrap" pos="absolute" inset={0} align="stretch">
      <Stack gap={8} p={8} w={180} style={{ flexShrink: 0, overflowY: "auto", borderRight: "1px solid var(--mantine-color-default-border)" }}>
        {browser.tabs.filter(item => item.owner === group).map(item => (
          <ThumbnailComponent key={item.id} tab={item} selected={item.id === tab?.id} area={area} />
        ))}
      </Stack>
      <Box ref={area} pos="relative" style={{ flex: 1, minWidth: 0 }}>
        {tab
          ? <BrowserPaneComponent key={tab.id} tab={tab} />
          : <Stack h="100%" align="center" justify="center"><Text c="dimmed">Select a tab on the left to show it here.</Text></Stack>}
      </Box>
    </Group>
  );
}
