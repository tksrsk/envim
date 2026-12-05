import React from "react";
import { ActionIcon, Box, Button, Divider, Menu } from "@mantine/core";

import { ISetting, ITab, IMenu } from "common/interface";
import { IFormRequest, schema } from "common/schema";

import { useEditor } from "renderer/context/editor";
import { useWorkspace } from "renderer/context/workspace";

import { useApp } from "renderer/context/app";
import { WorkspaceEmit } from "renderer/utils/emit";
import { icons, uiIcons } from "renderer/utils/icons";

import { SurfaceSwitchComponent, WorkspaceTabComponent } from "renderer/components/tab";
import { BrowserTablineComponent } from "renderer/components/browser/tabline";
import { NotificationComponent } from "renderer/components/notification";
import { MenuComponent, SubMenuComponent, MenuItemComponent, MenuLabelComponent, TreeMenuItems } from "renderer/components/menu";

interface Props {
  height: number;
  paddingLeft: number;
  paddingRight: number;
  onToggleSurface: () => void;
  onFocusEditor: () => void;
}

interface States {
  cwd: string;
  dragging: number;
  theme: "dark" | "light";
}

export function TablineComponent({ onToggleSurface, onFocusEditor, ...props }: Props) {
  const { options, mode, tabs, menus  } = useEditor();
  const { workspace, workspaces, emit } = useWorkspace();
  const { setting: { bookmarks }, mode: surface, history, updateApp } = useApp();
  const [state, setState] = React.useState<States>({ cwd: "", dragging: -1, theme: "dark" });

  React.useEffect(() => {
    emit.on("neovim:cwd", onNeovimCwd);
    emit.on("bookmark:save", onBookmarkSave);

    return () => {
      emit.off("neovim:cwd", onNeovimCwd);
      emit.off("bookmark:save", onBookmarkSave);
    };
  }, []);

  function toggleTheme() {
    setState(state => {
      const theme = state.theme === "dark" ? "light" : "dark";

      emit.send("neovim:command", `set background=${theme}`);

      return { ...state, theme };
    });
  }

  function onNeovimCwd(cwd: string) {
    setState(state => ({ ...state, cwd }));
  }

  function openBookmarkForm(e: React.MouseEvent, bookmark?: ISetting["bookmarks"][number]) {
    e.stopPropagation();

    emit.share("form:open", {
      title: " Bookmark",
      schema: schema.object({ name: schema.string("Name"), path: schema.string("Path") }, ["name", "path"]),
      values: bookmark ?? { name: state.cwd, path: state.cwd },
      actions: [
        { action: "save", name: "Save", color: "blue", font: uiIcons.save, submit: true },
        ...(bookmark ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
      ],
      reply: { event: "bookmark:save", via: "share", args: [bookmark?.path] },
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

  function runCommand(e: React.MouseEvent, command: string) {
    e.stopPropagation();
    e.preventDefault();

    emit.send("neovim:command", command);
  }

  function renderTab(i: number, tab: ITab) {
    const icon = icons.find(icon => tab.name.match(icon.match))!;

    function onDragStart() {
      setState(state => ({ ...state, dragging: i }));
    }

    function onDragOver(e: React.DragEvent) {
      e.preventDefault();
    }

    function onDragEnd() {
      setState(state => ({ ...state, dragging: -1 }));
    }

    function onDrop(e: React.DragEvent) {
      const next = i - state.dragging;

      if (next) {
        const prev = state.dragging + 1;
        const sign = next < 0 ? "-" : "+";
        const curr = tabs.findIndex(tab => tab.active) + 1;
        const offset = (() => {
          if (state.dragging < curr - 1 && i >= curr - 1) return -1;
          if (state.dragging > curr - 1 && i <= curr - 1) return 1;
          return 0;
        })();
        const prevCommand = prev === curr ? "" : `tabnext ${prev} |`;
        const nextCommand = prev === curr ? "" : `| tabnext ${curr + offset}`;

        runCommand(e, `${prevCommand} tabmove ${sign}${Math.abs(next)} ${nextCommand}`);
      }
    }

    return (
      <WorkspaceTabComponent key={i} color={icon.color} active={tab.active} title={tab.name}
        font={icon.font} text={tab.name.replace(/.*\//, "…/")}
        onClick={event => runCommand(event, `tabnext ${i + 1}`)}
        onClose={tabs.length > 1 ? event => runCommand(event, `confirm tabclose ${i + 1}`) : undefined}
        onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd} onDrop={onDrop} />
    );
  }

  function renderSubmenu(menus: IMenu[], base: string[]) {
    const sname = mode?.short_name;

    return !sname ? null : menus.map((menu, i) => {
      const command = [ ...base, menu.name.replace(/([\\. ])/g, "\\$1") ];

      const Submenu = base.length > 0 ? SubMenuComponent : MenuComponent;
      const Item = base.length > 0 ? MenuItemComponent : MenuLabelComponent;

      return menu.submenus?.length ? (
        <Submenu key={i} label={menu.name}>
          { renderSubmenu(menu.submenus, command)}
        </Submenu>
      ) : (
        <Item key={i} disabled={!(menu.mappings[sname]?.enabled && menu.mappings[sname]?.rhs)} onClick={(event: React.MouseEvent) => {
          onFocusEditor();
          runCommand(event, `emenu ${command.join(".")}`);
        }}>{ menu.name }</Item>
      );
    });
  }

  function renderBookmark() {
    const bookmark = bookmarks.find(({ path }) => path === workspace);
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
      <MenuItemComponent key={path} active={path === workspace} onClick={e => runCommand(e, `cd ${path}`)}
        leftSection={<Box component="i" c="green" style={{ visibility: Object.values(workspaces).includes(path) ? "visible" : "hidden" }}>{uiIcons.connected}</Box>}
        rightSection={<ActionIcon title="Edit" onClick={e => openBookmarkForm(e, bookmark)}><i>{uiIcons.edit}</i></ActionIcon>}
      >
        <div>{label}</div>
        <Box c="dimmed" fz="xs">{ path }</Box>
      </MenuItemComponent>
    );
  }

  return (
    <div className="envim-tabline" style={props}>
      <SurfaceSwitchComponent onClick={onToggleSurface} />
      {surface === "browser"
        ? <BrowserTablineComponent />
        : <>
          {options.ext_tabline && tabs.map((tab, i) => renderTab(i, tab))}
          <ActionIcon color="green" onClick={e => runCommand(e, "$tab split")}><i>{uiIcons.add}</i></ActionIcon>
        </>}
      <MenuComponent label={renderBookmark}>
        { query => <>
          <TreeMenuItems items={bookmarks} query={query} text={({ path }) => path} active={({ path }) => path === workspace} render={renderBookmarkItem} />
          <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={e => openBookmarkForm(e)}>Add</MenuItemComponent>
        </> }
      </MenuComponent>
      <div className="space dragable" />
      { renderSubmenu(menus, []) }
      <Divider orientation="vertical" mx={6} my={8} />
      <NotificationComponent />
      <ActionIcon color="violet" title="Agent" aria-label="Agent" onClick={() => updateApp(app => ({ ...app, acp: { ...app.acp, visible: !app.acp.visible } }))}><i>{uiIcons.agent}</i></ActionIcon>
      <MenuComponent label={() => <ActionIcon title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
        <Menu.CheckboxItem checked={history} onChange={checked => updateApp(app => ({ ...app, history: checked }))}>Message history</Menu.CheckboxItem>
        <Menu.Divider />
        { ["ext_tabline", "ext_cmdline", "ext_messages", "ext_popupmenu", "ext_termcolors"].map(ext => (
          <Menu.CheckboxItem key={ext} checked={!!options[ext]} onChange={checked => emit.send("neovim:ui:option", ext, checked)}>{ ext }</Menu.CheckboxItem>
        )) }
        <Menu.Divider />
        <MenuItemComponent closeMenuOnClick={false} onClick={toggleTheme}
          leftSection={<Box component="i" c={state.theme === "light" ? "orange" : "yellow"}>{state.theme === "light" ? "" : ""}</Box>}>
          {state.theme === "light" ? "Light" : "Dark"}
        </MenuItemComponent>
        <Menu.Divider />
        <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={e => runCommand(e, "confirm quitall")}>Quit all</MenuItemComponent>
        <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={() => Object.keys(workspaces).forEach(id => new WorkspaceEmit(id).send("neovim:command", "confirm quitall"))}>Quit all workspaces</MenuItemComponent>
      </MenuComponent>
    </div>
  );
}
