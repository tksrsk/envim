import React from "react";
import { ActionIcon, Box, Button, CloseButton, Divider, Group, Loader, Menu, Text } from "@mantine/core";

import { ISetting } from "common/interface";
import { IFormRequest, schema } from "common/schema";

import { useApp } from "renderer/context/app";
import { Emit, WorkspaceEmit } from "renderer/utils/emit";
import { uiIcons } from "renderer/utils/icons";

import { NotificationComponent } from "renderer/components/notification";
import { selectedTab } from "renderer/components/browser/shared";
import { MenuComponent, MenuItemComponent, TreeMenuItems } from "renderer/components/menu";

const envimIconUrl = new URL("../../assets/envim-icon.png", import.meta.url).href;

interface TabItem {
  key: React.Key;
  active?: boolean;
  badge?: React.ReactNode;
  color?: string;
  font: string;
  glyph?: React.ReactNode;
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

export function TabsComponent({ items, onMove, onAdd }: { items: TabItem[]; onMove: (from: number, to: number) => void; onAdd: () => void }) {
  const dragging = React.useRef(-1);

  return (
    <>
      <div style={{ display: "flex", minWidth: 0, overflowX: "auto", overflowY: "hidden" }}>
        {items.map(({ key, active, badge, color, font, glyph, text, title, onClick, onClose }, i) => (
          <div key={key} title={title} onClick={onClick} className="animate fade-in hover workspace-tab" data-active={active || undefined} draggable
            onDragStart={() => { dragging.current = i; }}
            onDragOver={event => event.preventDefault()}
            onDragEnd={() => { dragging.current = -1; }}
            onDrop={() => dragging.current < 0 || dragging.current === i || onMove(dragging.current, i)}>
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
  const { setting, mode, browser, browserFocus, history, workspaces, workspaceId, cwd, updateApp } = useApp();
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
    if (mode === "editor" && !browser.tabs.length) return void Emit.send("browser:open", "");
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

  const current = selectedTab(browser);
  const browserTabs = browser.tabs.flatMap((tab, i): (TabItem & { tabId: number })[] => {
    const { owner } = tab;
    if (owner === undefined) {
      const title = tab.title || "New tab";
      return [{
        key: tab.id, tabId: tab.id, active: current?.id === tab.id, font: "󰖟", text: title, title,
        glyph: tab.loading ? <Loader size="1em" /> : <TabFavicon key={tab.favicon} src={tab.favicon} />,
        onClick: () => void Emit.send("browser:tabs:select", tab.id),
        onClose: (event: React.MouseEvent) => { event.stopPropagation(); void Emit.send("browser:tabs:close", tab.id); },
      }];
    }
    if (browser.tabs.findIndex(item => item.owner === owner) !== i) return [];

    const name = path(owner)?.split("/").filter(Boolean).pop() || owner;
    return [{
      key: `shared:${owner}`, tabId: tab.id, active: current?.owner === owner, color: owner === workspaceId ? "violet" : "dimmed", font: uiIcons.agent, text: name,
      title: `Tabs shared with the agent in ${path(owner) ?? owner}`,
      onClick: () => void Emit.send("browser:tabs:select", browser.tabs.find(item => item.owner === owner && item.id === browserFocus[owner])?.id ?? tab.id),
    }];
  });

  return (
    <div className="envim-tabline" style={props}>
      <ActionIcon onClick={toggleSurface}><img src={envimIconUrl} alt="" style={{ width: "1.45em", height: "1.45em" }} /></ActionIcon>
      {mode === "browser"
        ? <TabsComponent items={browserTabs} onAdd={() => void Emit.send("browser:open", "")}
            onMove={(from, to) => void Emit.send("browser:tabs:move", browserTabs[from].tabId, browserTabs[to].tabId)} />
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
      <ActionIcon color="violet" title="Agent" aria-label="Agent" disabled={!emit} onClick={() => updateApp(app => ({ ...app, acp: { ...app.acp, visible: !app.acp.visible } }))}><i>{uiIcons.agent}</i></ActionIcon>
      <MenuComponent label={() => <ActionIcon title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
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
