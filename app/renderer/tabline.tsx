import React from "react";
import { ActionIcon, Box, Button, Divider, Loader, Menu } from "@mantine/core";

import { appEvents, browserEvents, neovimEvents } from "envim/shared/common/events";
import { ISetting } from "envim/shared/common/setting";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { useApp } from "envim/shared/renderer/appcontext";
import { Emit, WorkspaceEmit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";

import { NotificationComponent } from "envim/app/renderer/notification";
import { draggingTab, selectedTab } from "envim/browser/renderer/grouptabs";
import { MenuComponent, MenuItemComponent, TreeMenuItemsComponent } from "envim/shared/renderer/menu";
import { TabsComponent, type ITabDrop, type ITabItem } from "envim/shared/renderer/tabs";

const envimIconUrl = new URL("../../assets/envim-icon.png", import.meta.url).href;

interface Props {
  height: number;
  paddingLeft: number;
  paddingRight: number;
  theme: "dark" | "light";
}

function TabFaviconComponent({ src }: { src?: string }) {
  const [failed, setFailed] = React.useState(false);
  return src && !failed
    ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}
        style={{ width: "1em", height: "1em", flexShrink: 0, objectFit: "contain" }} />
    : <i>󰖟</i>;
}

export function TablineComponent({ theme, ...props }: Props) {
  const { setting, mode, browser, history, workspaces, workspaceId, sessionId, cwd, updateApp } = useApp();
  const { bookmarks, options } = setting;
  const path = (id: string) => workspaces.find(workspace => workspace.id === id)?.path;
  const workspace = path(workspaceId);
  const emit = workspaceId ? new WorkspaceEmit(workspaceId) : undefined;
  const setTabSlot = React.useCallback((tabSlot: HTMLElement | null) => { updateApp(app => ({ ...app, tabSlot: tabSlot ?? undefined })); }, []);
  const setMenuSlot = React.useCallback((menuSlot: HTMLElement | null) => { updateApp(app => ({ ...app, menuSlot: menuSlot ?? undefined })); }, []);

  React.useEffect(() => {
    Emit.on(appEvents.local.bookmarkReply, onAppBookmarkReply);
    return () => Emit.off(appEvents.local.bookmarkReply, onAppBookmarkReply);
  }, []);

  function onSurfaceToggle() {
    if (mode === "editor" && !browser.groups.length) return void Emit.send(browserEvents.request.tabOpen, "");
    updateApp(app => ({ ...app, mode: app.mode === "browser" ? "editor" : "browser" }));
  }

  function openBookmarkForm(e: React.MouseEvent, bookmark?: ISetting["bookmarks"][number]) {
    e.stopPropagation();

    Emit.share(appEvents.notice.formRequested, {
      title: " Bookmark",
      schema: schema.object({ name: schema.string("Name"), path: schema.string("Path") }, ["name", "path"]),
      values: bookmark ?? { name: cwd, path: cwd },
      actions: [
        { action: "save", name: "Save", color: "blue", font: uiIcons.save, submit: true },
        ...(bookmark ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
      ],
      reply: { event: appEvents.local.bookmarkReply, via: "share", args: [bookmark?.path] },
    } satisfies IFormRequest);
  }

  function onAppBookmarkReply(original: string | undefined, action?: string, values?: { name: string; path: string }) {
    if (action !== "delete" && (action !== "save" || !values)) return;

    updateApp(({ setting, ...app }) => {
      const replaced = [original, values?.path];
      const others = setting.bookmarks.filter(bookmark => !replaced.includes(bookmark.path));
      const bookmarks = action === "save" && values
        ? [...others, {
          name: values.name.replace(/^\//, "").replace(/\/+/, "/").replace(/\/$/, ""),
          path: values.path,
          selected: setting.bookmarks.some(bookmark => bookmark.selected && replaced.includes(bookmark.path)),
        }]
        : others;

      return { ...app, setting: { ...setting, bookmarks: bookmarks.sort((a, b) => a.name > b.name ? 1 : -1) } };
    });
  }

  function selectBookmark(path: string) {
    if (emit) void emit.send(neovimEvents.request.commandRun, `cd ${path}`);
    else updateApp(app => ({ ...app, setting: { ...app.setting, bookmarks: app.setting.bookmarks.map(bookmark => ({ ...bookmark, selected: bookmark.path === path })) } }));
  }

  function toggleOption(ext: string, checked: boolean) {
    updateApp(app => ({ ...app, setting: { ...app.setting, options: { ...app.setting.options, [ext]: checked } } }));
    workspaces.forEach(({ id }) => new WorkspaceEmit(id).send(neovimEvents.request.optionSet, ext, checked));
  }

  function isCurrent({ path, selected }: ISetting["bookmarks"][number]) {
    return workspace === undefined ? selected : path === workspace;
  }

  function renderBookmark() {
    const bookmark = bookmarks.find(isCurrent);
    const text = bookmark && bookmark.name.split("/").pop() || "";
    const color = bookmark ? "blue" : "gray";
    const font = <i>{bookmark ? "" : ""}</i>;
    return text
      ? <Button variant="subtle" color={color} size="compact-xs" className="envim-inline-button" leftSection={font}>{text}</Button>
      : <ActionIcon color={color}>{font}</ActionIcon>;
  }

  function renderBookmarkItem(bookmark: ISetting["bookmarks"][number], label: string) {
    const { path } = bookmark;

    return (
      <MenuItemComponent key={path} active={isCurrent(bookmark)} onClick={() => selectBookmark(path)}
        leftSection={<Box component="i" c="green" style={{ visibility: workspaces.some(workspace => workspace.path === path) ? "visible" : "hidden" }}>{uiIcons.connected}</Box>}
        rightSection={<ActionIcon title="Edit" onClick={e => openBookmarkForm(e, bookmark)}><i>{uiIcons.edit}</i></ActionIcon>}
      >
        <div>{label}</div>
        <Box c="dimmed" fz="xs">{ path }</Box>
      </MenuItemComponent>
    );
  }

  const current = selectedTab(browser)?.group;
  const sessionName = (id: string) => workspaces.flatMap(workspace => workspace.acp?.sessions ?? []).find(session => session.id === id)?.name;
  const browserTabs = browser.groups.map((group): ITabItem & { groupId: string } => {
    const [first] = group.tabs;
    const single = group.tabs.length === 1;
    const text = (single ? first.title : group.name ?? (group.sessionId && sessionName(group.sessionId)) ?? first.title) || "New tab";
    return {
      key: group.id, groupId: group.id, tabId: single ? first.id : undefined, active: current?.id === group.id, text,
      title: group.sessionId ? `${text} (shared with ${group.sessionId === sessionId ? "the agent" : "another agent session"})` : text,
      shared: group.sessionId ? group.sessionId === sessionId ? "current" : "other" : undefined,
      font: group.sessionId ? uiIcons.agent : single ? "󰖟" : "󰓩",
      color: group.sessionId ? group.sessionId === sessionId ? "violet" : "dimmed" : undefined,
      glyph: single && !group.sessionId ? first.loading ? <Loader size="1em" /> : <TabFaviconComponent key={first.favicon} src={first.favicon} /> : undefined,
      onClick: () => void Emit.send(browserEvents.request.tabSelect, "group", group.id),
      onClose: single && !group.sessionId ? (event: React.MouseEvent) => { event.stopPropagation(); void Emit.send(browserEvents.request.tabClose, first.id); } : undefined,
    };
  });

  const browserDrop: ITabDrop = {
    accepts: (from, to, side) => {
      const target = browser.groups[to];
      const source = from === undefined ? draggingTab.current?.groupId : browser.groups[from].sessionId ? undefined : browser.groups[from].id;
      if (side !== "join") return !!source;
      return !!source && source !== target.id && (!target.sessionId || target.sessionId === sessionId);
    },
    drop: (from, to, side) => {
      const target = browser.groups[to].id;
      if (from !== undefined) void Emit.send(browserEvents.request.groupMerge, browser.groups[from].id, target);
      else if (draggingTab.current) void Emit.send(browserEvents.request.tabMove, draggingTab.current.tabId, target, side);
    },
  };

  return (
    <div className="envim-tabline" style={props}>
      <ActionIcon data-hint-key="a" aria-label={mode === "editor" ? "Browser" : "Neovim"} onClick={onSurfaceToggle}><img src={envimIconUrl} alt="" style={{ width: "1.45em", height: "1.45em" }} /></ActionIcon>
      {mode === "browser"
        ? <TabsComponent items={browserTabs} onAdd={() => void Emit.send(browserEvents.request.tabOpen, "")}
            onMove={(from, to) => void Emit.send(browserEvents.request.groupMove, browserTabs[from].groupId, browserTabs[to].groupId)} drop={browserDrop} />
        : <div ref={setTabSlot} style={{ display: "contents" }} />}
      <MenuComponent label={renderBookmark}>
        { query => <>
          <TreeMenuItemsComponent items={bookmarks} query={query} text={({ path }) => path} active={isCurrent} render={renderBookmarkItem} />
          <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={e => openBookmarkForm(e)}>Add</MenuItemComponent>
        </> }
      </MenuComponent>
      <div className="space draggable" />
      <div ref={setMenuSlot} style={{ display: "contents" }} />
      <Divider orientation="vertical" mx={6} my={8} />
      <NotificationComponent />
      <ActionIcon color="violet" data-hint-key="g" title="Agent" aria-label="Agent" disabled={!emit} onClick={() => updateApp(app => ({ ...app, acp: { ...app.acp, visible: !app.acp.visible } }))}><i>{uiIcons.agent}</i></ActionIcon>
      <MenuComponent label={() => <ActionIcon data-hint-key="k" title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
        <Menu.CheckboxItem checked={history} onChange={checked => updateApp(app => ({ ...app, history: checked }))}>Message history</Menu.CheckboxItem>
        <Menu.Divider />
        { (emit ? ["ext_tabline", "ext_cmdline", "ext_messages", "ext_popupmenu", "ext_termcolors"] : Object.keys(options)).map(ext => (
          <Menu.CheckboxItem key={ext} checked={!!options[ext]} onChange={checked => toggleOption(ext, checked)}>{ ext }</Menu.CheckboxItem>
        )) }
        <Menu.Divider />
        <MenuItemComponent closeMenuOnClick={false} onClick={() => void Emit.send(appEvents.request.themeSet, theme === "light" ? "dark" : "light")}
          leftSection={<Box component="i" c={theme === "light" ? "orange" : "yellow"}>{theme === "light" ? "" : ""}</Box>}>
          {theme === "light" ? "Light" : "Dark"}
        </MenuItemComponent>
        {emit && <>
          <Menu.Divider />
          <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={() => emit.send(neovimEvents.request.commandRun, "confirm quitall")}>Quit all</MenuItemComponent>
          <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={() => workspaces.forEach(({ id }) => new WorkspaceEmit(id).send(neovimEvents.request.commandRun, "confirm quitall"))}>Quit all workspaces</MenuItemComponent>
        </>}
      </MenuComponent>
    </div>
  );
}
