import React from "react";
import { ActionIcon, Box, Group, Stack, ThemeIcon } from "@mantine/core";

import type { IBrowserState, IBrowserTab } from "common/interface";
import { useApp } from "renderer/context/app";
import { Emit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";
import { BrowserPaneComponent } from "renderer/components/browser/pane";

export function selectedTab({ tabs, selected }: IBrowserState) {
  return tabs.find(tab => tab.id === selected);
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
    if (owner) updateApp(app => ({ ...app, browserFocus: { ...app.browserFocus, [owner]: tab.id } }));
    void Emit.send("browser:tabs:select", tab.id);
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

export function SharedTabsComponent({ tab }: { tab: IBrowserTab }) {
  const { browser } = useApp();
  const area = React.useRef<HTMLDivElement>(null);

  return (
    <Group gap={0} wrap="nowrap" pos="absolute" inset={0} align="stretch">
      <Stack gap={8} p={8} w={180} style={{ flexShrink: 0, overflowY: "auto", borderRight: "1px solid var(--mantine-color-default-border)" }}>
        {browser.tabs.filter(item => item.owner === tab.owner).map(item => (
          <ThumbnailComponent key={item.id} tab={item} selected={item.id === tab.id} area={area} />
        ))}
      </Stack>
      <Box ref={area} pos="relative" style={{ flex: 1, minWidth: 0 }}>
        <BrowserPaneComponent key={tab.id} tab={tab} />
      </Box>
    </Group>
  );
}
