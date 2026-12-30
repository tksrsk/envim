import React from "react";
import { ActionIcon, Box, Button, Group, NavLink, Popover, Text } from "@mantine/core";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { INotification } from "envim/shared/common/types/app";

import { childText, isChild, itemKey, notificationDetail, resolve, suppressed, visibleItems, type NoticeItem } from "envim/app/renderer/notificationlogic";
import { useApp } from "envim/shared/renderer/appcontext";
import { Emit, WorkspaceEmit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";

import { trackMenu } from "envim/shared/renderer/menu";

const kindColors = { waiting: "yellow", done: "green", info: "blue", error: "red" };
const kindIcons = { waiting: uiIcons.pending, done: uiIcons.success, info: uiIcons.info, error: uiIcons.error };

export function NotificationComponent() {
  const { setting, acp: { visible, viewingId }, notifications, notificationOpen, workspaces, workspaceId: current, sessionId: currentSession, updateApp, connect } = useApp();
  const [hover, setHover] = React.useState(false);
  const timer = React.useRef(0);
  const bell = React.useRef<HTMLButtonElement>(null);
  // The place of the row that was dismissed, so that the focus goes to the row that took its place.
  const focusRow = React.useRef<number>(undefined);
  const workspace = (id: string) => workspaces.find(workspace => workspace.id === id);
  const items = notifications.filter(item => !item.workspaceId || workspace(item.workspaceId));
  const { shown, hidden } = visibleItems(items);
  const color = items.some(item => item.kind === "error") ? "red" : "yellow";
  const isViewing = (item: NoticeItem) => suppressed(item, { current, visible, sessionId: currentSession, viewingId });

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
  }, [current, visible, currentSession, viewingId]);

  React.useEffect(() => {
    function onAppNotificationResolved(workspaceId: string, _sessionId: string, childSessionId: string) {
      updateApp(app => {
        const next = resolve(app.notifications, workspaceId, childSessionId);
        return next === app.notifications ? app : { ...app, notifications: next };
      });
    }

    Emit.on(appEvents.notice.notificationResolved, onAppNotificationResolved);
    return () => Emit.off(appEvents.notice.notificationResolved, onAppNotificationResolved);
  }, []);

  React.useEffect(() => {
    updateApp(app => app.notifications.some(isViewing) ? { ...app, notifications: app.notifications.filter(item => !isViewing(item)) } : app);
  }, [current, visible, currentSession, viewingId]);

  React.useEffect(() => {
    if (focusRow.current === undefined) return;

    const opens = [...bell.current?.parentElement?.querySelectorAll<HTMLElement>("[data-child-notice] button:first-of-type") ?? []];
    (opens[Math.min(focusRow.current, opens.length - 1)] ?? bell.current)?.focus();
    focusRow.current = undefined;
  }, [notifications]);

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

  function remove(item: NoticeItem) {
    updateApp(app => ({ ...app, notifications: app.notifications.filter(other => itemKey(other) !== itemKey(item)) }));
  }

  function onOpen(item: NoticeItem) {
    const { workspaceId, source, sessionId, childSessionId } = item;

    onClose();
    remove(item);
    if (source === "app") return;
    workspaceId === current || connect(setting, workspace(workspaceId)?.path);
    if (source === "neovim") return;

    updateApp(app => app.acp.visible ? app : { ...app, acp: { ...app.acp, visible: true } });
    const emit = new WorkspaceEmit(workspaceId);
    sessionId && workspace(workspaceId)?.acp?.sessionId !== sessionId && emit.send(acpEvents.request.sessionSwitch, sessionId);
    sessionId && childSessionId && emit.share(acpEvents.local.subagentView, childSessionId, sessionId);
  }

  function onDismiss(item: NoticeItem, row: number) {
    focusRow.current = row;
    if (items.length === 1) setHover(false);
    updateApp(app => {
      const rest = app.notifications.filter(other => itemKey(other) !== itemKey(item));
      return { ...app, notifications: rest, notificationOpen: rest.length ? app.notificationOpen : false };
    });
  }

  function workspaceName(workspaceId: string) {
    const path = workspace(workspaceId)?.path;
    return setting.bookmarks.find(bookmark => bookmark.path === path)?.name.split("/").pop() || path;
  }

  function heading(item: NoticeItem) {
    return <>
      {item.workspaceId && item.workspaceId !== current && <Text span inherit c="blue">{workspaceName(item.workspaceId)} › </Text>}
      {item.name}
    </>;
  }

  let childRow = 0;

  return (
    <Popover opened={items.length > 0 && (notificationOpen || hover)} onDismiss={onClose} position="bottom-end" withArrow shadow="md" width={280} withinPortal={false}>
      <Popover.Target>
        <ActionIcon ref={bell} color={items.length ? color : "gray"} title="Notifications" aria-label="Notifications" onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={() => updateApp(app => ({ ...app, notificationOpen: !app.notificationOpen }))}>
          <i>{uiIcons.notification}</i>
        </ActionIcon>
      </Popover.Target>
      <Popover.Dropdown ref={trackMenu} p={4} style={{ whiteSpace: "normal" }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
        {shown.map(item => {
          if (!isChild(item)) {
            return (
              <NavLink key={itemKey(item)} py={4} px={8} onClick={() => onOpen(item)}
                leftSection={<Box component="i" c={kindColors[item.kind]}>{kindIcons[item.kind]}</Box>}
                label={heading(item)}
                title={item.kind === "waiting" || item.kind === "done" ? undefined : item.detail}
                description={<Text inherit lineClamp={3}>{notificationDetail(item)}</Text>}
                styles={{ label: { fontSize: "var(--mantine-font-size-xs)" }, description: { fontSize: "var(--mantine-font-size-xs)" } }}
              />
            );
          }

          const row = childRow++;
          return (
            <Group key={itemKey(item)} data-child-notice={itemKey(item)} wrap="nowrap" align="flex-start" gap={8} py={4} px={8}>
              <Box component="i" c={kindColors[item.kind]}>{kindIcons[item.kind]}</Box>
              <Box style={{ flex: 1, minWidth: 0 }}>
                <Text fz="xs" fw={500}>{heading(item)}</Text>
                <Text fz="xs" c="dimmed" lineClamp={3}>{childText(item)}</Text>
              </Box>
              <Button size="compact-xs" variant="light" onClick={() => onOpen(item)}>Open</Button>
              <ActionIcon size="sm" variant="subtle" color="gray" aria-label="Dismiss notification" onClick={() => onDismiss(item, row)}><i>{uiIcons.close}</i></ActionIcon>
            </Group>
          );
        })}
        {hidden > 0 && <Text fz="xs" c="dimmed" py={4} px={8}>{`+${hidden} more`}</Text>}
      </Popover.Dropdown>
    </Popover>
  );
}
