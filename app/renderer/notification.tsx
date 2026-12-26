import React from "react";
import { ActionIcon, Box, NavLink, Popover, Text } from "@mantine/core";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { INotification } from "envim/shared/common/types/app";

import { useApp } from "envim/shared/renderer/appcontext";
import { Emit, WorkspaceEmit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";

import { trackMenu } from "envim/shared/renderer/menu";

type Item = INotification & { workspaceId: string };

function isStatus({ kind }: INotification) {
  return kind === "waiting" || kind === "done";
}

function itemKey(item: Item) {
  return `${item.workspaceId}:${item.source}:${item.sessionId ?? ""}:${isStatus(item) ? "" : item.detail}`;
}

const kindColors = { waiting: "yellow", done: "green", info: "blue", error: "red" };
const kindIcons = { waiting: uiIcons.pending, done: uiIcons.success, info: uiIcons.info, error: uiIcons.error };

function notificationDetail({ kind, detail }: INotification) {
  return detail || (kind === "waiting" ? "Waiting for input" : "Completed");
}

export function NotificationComponent() {
  const { setting, acp: { visible }, notifications, notificationOpen, workspaces, workspaceId: current, sessionId: currentSession, updateApp, connect } = useApp();
  const [hover, setHover] = React.useState(false);
  const timer = React.useRef(0);
  const workspace = (id: string) => workspaces.find(workspace => workspace.id === id);
  const items = notifications.filter(item => !item.workspaceId || workspace(item.workspaceId));
  const viewing = visible ? currentSession : undefined;
  const color = items.some(item => item.kind === "error") ? "red" : "yellow";
  const isViewing = ({ workspaceId, source, sessionId, kind, detail }: Item) => (kind === "waiting" || kind === "done" && !detail) &&
    !!workspaceId && workspaceId === current && (source === "neovim" || sessionId === viewing);

  React.useEffect(() => {
    function onAppNotificationAdded(workspaceId: string, notification: INotification) {
      const item = { ...notification, workspaceId };
      if (isViewing(item)) return;

      updateApp(app => ({
        ...app,
        notificationOpen: true,
        notifications: [...app.notifications.filter(other => itemKey(other) !== itemKey(item)), item],
      }));
    }

    Emit.on(appEvents.notice.notificationAdded, onAppNotificationAdded);
    return () => Emit.off(appEvents.notice.notificationAdded, onAppNotificationAdded);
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
    updateApp(app => ({ ...app, notifications: app.notifications.filter(other => itemKey(other) !== itemKey(item)) }));
    if (source === "app") return;
    workspaceId === current || connect(setting, workspace(workspaceId)?.path);
    if (source === "neovim") return;

    updateApp(app => app.acp.visible ? app : { ...app, acp: { ...app.acp, visible: true } });
    sessionId && workspace(workspaceId)?.acp?.sessionId !== sessionId && new WorkspaceEmit(workspaceId).send(acpEvents.request.sessionSwitch, sessionId);
  }

  function workspaceName(workspaceId: string) {
    const path = workspace(workspaceId)?.path;
    return setting.bookmarks.find(bookmark => bookmark.path === path)?.name.split("/").pop() || path;
  }

  return (
    <Popover opened={items.length > 0 && (notificationOpen || hover)} onDismiss={onClose} position="bottom-end" withArrow shadow="md" width={280}>
      <Popover.Target>
        <ActionIcon color={items.length ? color : "gray"} title="Notifications" aria-label="Notifications" onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={() => updateApp(app => ({ ...app, notificationOpen: !app.notificationOpen }))}>
          <i>{uiIcons.notification}</i>
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown ref={trackMenu} p={4} onMouseEnter={onEnter} onMouseLeave={onLeave}>
        {items.map(item => (
          <NavLink key={itemKey(item)} py={4} px={8} onClick={() => onOpen(item)}
            leftSection={<Box component="i" c={kindColors[item.kind]}>{kindIcons[item.kind]}</Box>}
            label={<>
              {item.workspaceId && item.workspaceId !== current && <Text span inherit c="blue">{workspaceName(item.workspaceId)} › </Text>}
              {item.name}
            </>}
            title={isStatus(item) ? undefined : item.detail}
            description={<Text inherit lineClamp={3}>{notificationDetail(item)}</Text>}
            styles={{ label: { fontSize: "var(--mantine-font-size-xs)" }, description: { fontSize: "var(--mantine-font-size-xs)" } }}
          />
        ))}
      </Popover.Dropdown>
    </Popover>
  );
}
