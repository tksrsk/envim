import React from "react";
import { ActionIcon, Badge, Box, Group, NavLink, Popover, Text } from "@mantine/core";

import { INotification } from "common/interface";

import { useApp } from "renderer/context/app";
import { Emit, WorkspaceEmit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";

import { trackMenu } from "renderer/components/menu";

type Item = INotification & { workspaceId: string };

function itemKey({ workspaceId, source, sessionId, kind, detail }: Item) {
  return `${workspaceId}:${source}:${sessionId ?? ""}:${kind === "error" ? detail : ""}`;
}

const kindColors = { waiting: "yellow", done: "green", error: "red" };
const kindIcons = { waiting: uiIcons.pending, done: uiIcons.success, error: uiIcons.error };

function notificationDetail({ kind, detail }: INotification) {
  return detail || (kind === "waiting" ? "Waiting for input" : "Completed");
}

export function NotificationComponent() {
  const { setting, acp: { visible, sessions }, notifications, notificationOpen, workspaces, workspaceId: current, updateApp, connect } = useApp();
  const [hover, setHover] = React.useState(false);
  const timer = React.useRef(0);
  const items = notifications.filter(item => !item.workspaceId || workspaces[item.workspaceId]);
  const viewing = visible ? sessions[current] : undefined;
  const color = items.some(item => item.kind === "error") ? "red" : "yellow";
  const isViewing = ({ workspaceId, source, sessionId }: Item) => !!workspaceId && workspaceId === current && (source === "neovim" || sessionId === viewing);

  React.useEffect(() => {
    function onNotification(workspaceId: string, notification: INotification) {
      const item = { ...notification, workspaceId };
      if (isViewing(item)) return;

      updateApp(app => ({
        ...app,
        notificationOpen: true,
        notifications: [...app.notifications.filter(other => itemKey(other) !== itemKey(item)), item],
      }));
    }

    Emit.on("app:notification", onNotification);
    return () => Emit.off("app:notification", onNotification);
  }, [current, viewing]);

  React.useEffect(() => {
    updateApp(app => app.notifications.some(isViewing) ? { ...app, notifications: app.notifications.filter(item => !isViewing(item)) } : app);
  }, [current, viewing]);

  function onEnter() {
    clearTimeout(timer.current);
    setHover(true);
  }

  function onLeave() {
    timer.current = +setTimeout(() => setHover(false), 200);
  }

  function onClose() {
    setHover(false);
    updateApp(app => app.notificationOpen ? { ...app, notificationOpen: false } : app);
  }

  function onOpen(item: Item) {
    const { workspaceId, source, sessionId } = item;

    onClose();
    if (source === "app") {
      updateApp(app => ({ ...app, notifications: app.notifications.filter(other => itemKey(other) !== itemKey(item)) }));
      return;
    }
    workspaceId === current || connect(setting, workspaces[workspaceId]);
    if (source === "neovim") return;

    updateApp(app => app.acp.visible ? app : { ...app, acp: { ...app.acp, visible: true } });
    sessions[workspaceId] === sessionId || new WorkspaceEmit(workspaceId).send("acp:session:switch", sessionId);
  }

  function workspaceName(workspaceId: string) {
    const path = workspaces[workspaceId];
    return setting.bookmarks.find(bookmark => bookmark.path === path)?.name.split("/").pop() || path;
  }

  return (
    <Popover opened={items.length > 0 && (notificationOpen || hover)} onDismiss={onClose} position="bottom-end" withArrow shadow="md" width={280}>
      <Popover.Target>
        <Group gap={2} wrap="nowrap" onMouseEnter={onEnter} onMouseLeave={onLeave}>
          <ActionIcon color={items.length ? color : "gray"} title="Notifications" aria-label="Notifications" onClick={() => updateApp(app => ({ ...app, notificationOpen: !app.notificationOpen }))}>
            <i>{uiIcons.notification}</i>
          </ActionIcon>
          {items.length > 0 && (
            <Badge size="xs" color={color} variant="light" circle title={`${items.length} notification${items.length === 1 ? "" : "s"}`}>{items.length}</Badge>
          )}
        </Group>
      </Popover.Target>
      <Popover.Dropdown ref={trackMenu} p={4} onMouseEnter={onEnter} onMouseLeave={onLeave}>
        {items.map(item => (
          <NavLink key={itemKey(item)} py={4} px={8} onClick={() => onOpen(item)}
            leftSection={<Box component="i" c={kindColors[item.kind]}>{kindIcons[item.kind]}</Box>}
            label={<>
              {item.workspaceId && item.workspaceId !== current && <Text span inherit c="blue">{workspaceName(item.workspaceId)} › </Text>}
              {item.name}
            </>}
            title={item.kind === "error" ? item.detail : undefined}
            description={<Text inherit lineClamp={3}>{notificationDetail(item)}</Text>}
            styles={{ label: { fontSize: "var(--mantine-font-size-xs)" }, description: { fontSize: "var(--mantine-font-size-xs)" } }}
          />
        ))}
      </Popover.Dropdown>
    </Popover>
  );
}
