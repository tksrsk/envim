import React from "react";
import { ActionIcon, Badge, Box, Group, NavLink, Popover, Text } from "@mantine/core";

import { IAcpAttention } from "common/interface";

import { useApp } from "renderer/context/app";
import { useWorkspace } from "renderer/context/workspace";
import { Emit, WorkspaceEmit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";

import { trackMenu } from "renderer/components/menu";

function attentionDetail({ kind, detail }: IAcpAttention) {
  return detail || (kind === "waiting" ? "Waiting for input" : "Completed");
}

export function AttentionComponent() {
  const { setting, acp: { visible, sessions, attention, attentionOpen }, updateApp, connect } = useApp();
  const { active, workspace, workspaces, emit } = useWorkspace();
  const [hover, setHover] = React.useState(false);
  const timer = React.useRef(0);
  const items = attention.filter(item => workspaces[item.workspaceId]);
  const viewing = visible ? sessions[emit.workspaceId] : undefined;
  const isViewing = (workspaceId: string, sessionId: string) => workspaceId === emit.workspaceId && sessionId === viewing;

  React.useEffect(() => {
    if (!active) return;

    function onAcpAttention(workspaceId: string, item: IAcpAttention) {
      if (isViewing(workspaceId, item.sessionId)) return;

      updateApp(app => ({ ...app, acp: {
        ...app.acp,
        attentionOpen: true,
        attention: [...app.acp.attention.filter(other => other.workspaceId !== workspaceId || other.sessionId !== item.sessionId), { ...item, workspaceId }],
      } }));
    }

    Emit.on("acp:attention", onAcpAttention);
    return () => Emit.off("acp:attention", onAcpAttention);
  }, [active, viewing]);

  React.useEffect(() => {
    if (!active || !viewing) return;

    updateApp(app => app.acp.attention.some(item => isViewing(item.workspaceId, item.sessionId))
      ? { ...app, acp: { ...app.acp, attention: app.acp.attention.filter(item => !isViewing(item.workspaceId, item.sessionId)) } }
      : app);
  }, [active, viewing]);

  function onEnter() {
    clearTimeout(timer.current);
    setHover(true);
  }

  function onLeave() {
    timer.current = +setTimeout(() => setHover(false), 200);
  }

  function onClose() {
    setHover(false);
    updateApp(app => app.acp.attentionOpen ? { ...app, acp: { ...app.acp, attentionOpen: false } } : app);
  }

  function onOpen({ workspaceId, sessionId }: typeof items[number]) {
    onClose();
    workspaceId === emit.workspaceId || connect(setting, workspaces[workspaceId]);
    updateApp(app => app.acp.visible ? app : { ...app, acp: { ...app.acp, visible: true } });
    sessions[workspaceId] === sessionId || new WorkspaceEmit(workspaceId).send("acp:session:switch", sessionId);
  }

  function workspaceName(workspaceId: string) {
    const path = workspaces[workspaceId];
    return setting.bookmarks.find(bookmark => bookmark.path === path)?.name.split("/").pop() || path;
  }

  return (
    <Popover opened={items.length > 0 && (attentionOpen || hover)} onDismiss={onClose} position="bottom-end" withArrow shadow="md" width={280}>
      <Popover.Target>
        <Group gap={2} wrap="nowrap" onMouseEnter={onEnter} onMouseLeave={onLeave}>
          <ActionIcon color="violet" title="Agent" aria-label="Agent" onClick={() => updateApp(app => ({ ...app, acp: { ...app.acp, visible: !app.acp.visible } }))}>
            <i>{uiIcons.agent}</i>
          </ActionIcon>
          {items.length > 0 && (
            <Badge size="xs" color="yellow" variant="light" circle title={`${items.length} session${items.length === 1 ? "" : "s"} need attention`}>{items.length}</Badge>
          )}
        </Group>
      </Popover.Target>
      <Popover.Dropdown ref={trackMenu} p={4} onMouseEnter={onEnter} onMouseLeave={onLeave}>
        {items.map(item => (
          <NavLink key={`${item.workspaceId}:${item.sessionId}`} py={4} px={8} onClick={() => onOpen(item)}
            leftSection={<Box component="i" c={item.kind === "waiting" ? "yellow" : "green"}>{item.kind === "waiting" ? uiIcons.pending : uiIcons.success}</Box>}
            label={<>
              {workspaces[item.workspaceId] !== workspace && <Text span inherit c="blue">{workspaceName(item.workspaceId)} › </Text>}
              {item.name}
            </>}
            description={attentionDetail(item)}
            styles={{ label: { fontSize: "var(--mantine-font-size-xs)" }, description: { fontSize: "var(--mantine-font-size-xs)" } }}
          />
        ))}
      </Popover.Dropdown>
    </Popover>
  );
}
