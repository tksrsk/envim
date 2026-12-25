import React from "react";
import { ActionIcon, Box, Button, CloseButton, Divider, Group, Loader, Menu, Text } from "@mantine/core";

import { BrowserDropSide, ISetting } from "common/interface";
import { IFormRequest, schema } from "common/schema";

import { useApp } from "renderer/context/app";
import { Emit, WorkspaceEmit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";

import { NotificationComponent } from "renderer/components/notification";
import { draggingTab, selectedTab } from "renderer/components/browser/shared";
import { MenuComponent, MenuItemComponent, TreeMenuItems } from "renderer/components/menu";

const envimIconUrl = new URL("../../assets/envim-icon.png", import.meta.url).href;

interface TabItem {
  key: React.Key;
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

interface Props {
  height: number;
  paddingLeft: number;
  paddingRight: number;
  theme: "dark" | "light";
}

function TabFavicon({ src }: { src?: string }) {
  const [failed, setFailed] = React.useState(false);
  return src && !failed
    ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}
        style={{ width: "1em", height: "1em", flexShrink: 0, objectFit: "contain" }} />
    : <i>󰖟</i>;
}

export interface TabDrop {
  accepts: (from: number | undefined, to: number, side: BrowserDropSide) => boolean;
  drop: (from: number | undefined, to: number, side: BrowserDropSide) => void;
}

export function TabsComponent({ items, onMove, onAdd, drop }: { items: TabItem[]; onMove: (from: number, to: number) => void; onAdd: () => void; drop?: TabDrop }) {
  const dragging = React.useRef(-1);
  const [target, setTarget] = React.useState<{ index: number; side: BrowserDropSide }>();

  function sideAt(event: React.DragEvent<HTMLElement>, index: number): BrowserDropSide | undefined {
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
        {items.map(({ key, active, badge, color, font, glyph, shared, text, title, onClick, onClose }, i) => (
          <div key={key} title={title} onClick={onClick} className="animate fade-in hover workspace-tab" data-active={active || undefined} data-shared={shared} draggable
            data-drop={target?.index === i ? target.side : undefined}
            onDragStart={() => { dragging.current = i; }}
            onDragOver={event => onDragOver(event, i)}
            onDragLeave={() => setTarget(undefined)}
            onDragEnd={() => { dragging.current = -1; setTarget(undefined); }}
            onDrop={event => onDrop(event, i)}>
            <Group gap={4} wrap="nowrap" px={4} miw={0}>{glyph ?? <Box component="i" c={color}>{font}</Box>}<Text component="span" inherit truncate>{text}</Text>{badge}</Group>
            {onClose && <CloseButton className="contents workspace-tab-close" onClick={onClose} />}
          </div>
        ))}
      </div>
      <ActionIcon color="green" onClick={onAdd}><i>{uiIcons.add}</i></ActionIcon>
    </>
  );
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
    Emit.on("app:form:bookmark:save", onBookmarkSave);
    return () => Emit.off("app:form:bookmark:save", onBookmarkSave);
  }, []);

  function toggleSurface() {
    if (mode === "editor" && !browser.groups.length) return void Emit.send("browser:open", "");
    updateApp(app => ({ ...app, mode: app.mode === "browser" ? "editor" : "browser" }));
  }

  function openBookmarkForm(e: React.MouseEvent, bookmark?: ISetting["bookmarks"][number]) {
    e.stopPropagation();

    Emit.share("app:form:open", {
      title: " Bookmark",
      schema: schema.object({ name: schema.string("Name"), path: schema.string("Path") }, ["name", "path"]),
      values: bookmark ?? { name: cwd, path: cwd },
      actions: [
        { action: "save", name: "Save", color: "blue", font: uiIcons.save, submit: true },
        ...(bookmark ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
      ],
      reply: { event: "app:form:bookmark:save", via: "share", args: [bookmark?.path] },
    } satisfies IFormRequest);
  }

  function onBookmarkSave(original: string | undefined, action?: string, values?: { name: string; path: string }) {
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
    if (emit) void emit.send("neovim:command", `cd ${path}`);
    else updateApp(app => ({ ...app, setting: { ...app.setting, bookmarks: app.setting.bookmarks.map(bookmark => ({ ...bookmark, selected: bookmark.path === path })) } }));
  }

  function toggleOption(ext: string, checked: boolean) {
    updateApp(app => ({ ...app, setting: { ...app.setting, options: { ...app.setting.options, [ext]: checked } } }));
    workspaces.forEach(({ id }) => new WorkspaceEmit(id).send("neovim:ui:option", ext, checked));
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
  const browserTabs = browser.groups.map((group): TabItem & { groupId: string } => {
    const [first] = group.tabs;
    const single = group.tabs.length === 1;
    const text = (single ? first.title : group.name ?? (group.sessionId && sessionName(group.sessionId)) ?? first.title) || "New tab";
    return {
      key: group.id, groupId: group.id, active: current?.id === group.id, text,
      title: group.sessionId ? `${text} (shared with ${group.sessionId === sessionId ? "the agent" : "another agent session"})` : text,
      shared: group.sessionId ? group.sessionId === sessionId ? "current" : "other" : undefined,
      font: group.sessionId ? uiIcons.agent : single ? "󰖟" : "󰓩",
      color: group.sessionId ? group.sessionId === sessionId ? "violet" : "dimmed" : undefined,
      glyph: single && !group.sessionId ? first.loading ? <Loader size="1em" /> : <TabFavicon key={first.favicon} src={first.favicon} /> : undefined,
      onClick: () => void Emit.send("browser:tabs:select", "group", group.id),
      onClose: single && !group.sessionId ? (event: React.MouseEvent) => { event.stopPropagation(); void Emit.send("browser:tabs:close", first.id); } : undefined,
    };
  });

  const browserDrop: TabDrop = {
    accepts: (from, to, side) => {
      const target = browser.groups[to];
      const source = from === undefined ? draggingTab.current?.groupId : browser.groups[from].sessionId ? undefined : browser.groups[from].id;
      if (side !== "join") return !!source;
      return !!source && source !== target.id && (!target.sessionId || target.sessionId === sessionId);
    },
    drop: (from, to, side) => {
      const target = browser.groups[to].id;
      if (from !== undefined) void Emit.send("browser:groups:merge", browser.groups[from].id, target);
      else if (draggingTab.current) void Emit.send("browser:tab:move", draggingTab.current.tabId, target, side);
    },
  };

  return (
    <div className="envim-tabline" style={props}>
      <ActionIcon data-hint-key="a" aria-label={mode === "editor" ? "Browser" : "Neovim"} onClick={toggleSurface}><img src={envimIconUrl} alt="" style={{ width: "1.45em", height: "1.45em" }} /></ActionIcon>
      {mode === "browser"
        ? <TabsComponent items={browserTabs} onAdd={() => void Emit.send("browser:open", "")}
            onMove={(from, to) => void Emit.send("browser:groups:move", browserTabs[from].groupId, browserTabs[to].groupId)} drop={browserDrop} />
        : <div ref={setTabSlot} style={{ display: "contents" }} />}
      <MenuComponent label={renderBookmark}>
        { query => <>
          <TreeMenuItems items={bookmarks} query={query} text={({ path }) => path} active={isCurrent} render={renderBookmarkItem} />
          <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={e => openBookmarkForm(e)}>Add</MenuItemComponent>
        </> }
      </MenuComponent>
      <div className="space dragable" />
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
        <MenuItemComponent closeMenuOnClick={false} onClick={() => void Emit.send("neovim:theme", theme === "light" ? "dark" : "light")}
          leftSection={<Box component="i" c={theme === "light" ? "orange" : "yellow"}>{theme === "light" ? "" : ""}</Box>}>
          {theme === "light" ? "Light" : "Dark"}
        </MenuItemComponent>
        {emit && <>
          <Menu.Divider />
          <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={() => emit.send("neovim:command", "confirm quitall")}>Quit all</MenuItemComponent>
          <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={() => workspaces.forEach(({ id }) => new WorkspaceEmit(id).send("neovim:command", "confirm quitall"))}>Quit all workspaces</MenuItemComponent>
        </>}
      </MenuComponent>
    </div>
  );
}
