import React from "react";
import { ActionIcon, Box, Loader } from "@mantine/core";

import { WorkspaceTabComponent } from "renderer/components/tab";
import { useWorkspace } from "renderer/context/workspace";
import { Emit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";
import type { BrowserWorkspace } from "renderer/context/browser";

function TabFavicon({ src }: { src?: string }) {
  const [failed, setFailed] = React.useState(false);
  return src && !failed
    ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}
        style={{ width: "1em", height: "1em", flexShrink: 0, objectFit: "contain" }} />
    : <i>󰖟</i>;
}

export function BrowserTablineComponent({ state }: { state: BrowserWorkspace }) {
  const { emit, workspaces } = useWorkspace();
  const dragging = React.useRef<number>(undefined);
  return (
    <>
      <div style={{ display: "flex", minWidth: 0, overflowX: "auto", overflowY: "hidden" }}>
        {state.tabs.map(tab => {
          const active = state.selected === tab.id;
          const shared = tab.owner === emit.workspaceId;
          const title = tab.title || "New tab";
          const select = () => void Emit.send("browser:tabs:select", tab.id);
          const close = () => void Emit.send("browser:tabs:close", tab.id);
          return (
            <WorkspaceTabComponent key={tab.id} active={active} font="󰖟" text={title}
              title={tab.owner ? `${title} (shared with the agent in ${workspaces[tab.owner]})` : title}
              glyph={tab.loading ? <Loader size="1em" /> : <TabFavicon key={tab.favicon} src={tab.favicon} />}
              badge={tab.owner && <Box component="i" c={shared ? "violet" : "dimmed"}>{uiIcons.agent}</Box>}
              onClick={select}
              onDragStart={() => { dragging.current = tab.id; }}
              onDragOver={event => event.preventDefault()}
              onDragEnd={() => { dragging.current = undefined; }}
              onDrop={() => dragging.current === undefined || void Emit.send("browser:tabs:move", dragging.current, tab.id)}
              onClose={tab.owner ? undefined : event => { event.stopPropagation(); close(); }} />
          );
        })}
      </div>
      <ActionIcon color="green" onClick={() => void Emit.send("browser:open", "")}><i>{uiIcons.add}</i></ActionIcon>
    </>
  );
}
