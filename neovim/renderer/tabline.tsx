import React from "react";
import { createPortal } from "react-dom";

import { neovimEvents } from "envim/shared/common/events";
import { IMenu } from "envim/shared/common/types/neovim";

import { useEditor } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";

import { useApp } from "envim/shared/renderer/appcontext";
import { icons } from "envim/shared/renderer/icons";

import { MenuComponent, SubMenuComponent, MenuItemComponent, MenuLabelComponent } from "envim/shared/renderer/menu";
import { TabsComponent } from "envim/shared/renderer/tabs";

export function NeovimTablineComponent({ onFocusEditor }: { onFocusEditor: () => void }) {
  const { options, mode, tabs, menus } = useEditor();
  const { active, emit } = useNeovimWorkspace();
  const { tabSlot, menuSlot, updateApp } = useApp();
  const [cwd, setCwd] = React.useState("");
  const cmdline = ["c", "ci", "cr"].includes(mode?.short_name ?? "");
  function selectTab(event: React.MouseEvent, tabId: number) {
    event.stopPropagation();
    event.preventDefault();
    void emit.send(neovimEvents.request.inputSend, "select", 0, tabId);
  }

  React.useEffect(() => {
    emit.on(neovimEvents.notice.cwdChanged, setCwd);
    return () => emit.off(neovimEvents.notice.cwdChanged, setCwd);
  }, []);

  React.useEffect(() => {
    active && updateApp(app => app.cwd === cwd ? app : { ...app, cwd });
  }, [active, cwd]);

  function runCommand(e: React.MouseEvent | undefined, command: string) {
    e?.stopPropagation();
    e?.preventDefault();

    if (cmdline) return;
    emit.send(neovimEvents.request.commandRun, command);
  }

  function onMove(from: number, to: number) {
    const prev = from + 1;
    const curr = tabs.findIndex(tab => tab.active) + 1;
    const offset = from < curr - 1 && to >= curr - 1 ? -1 : from > curr - 1 && to <= curr - 1 ? 1 : 0;
    const prevCommand = prev === curr ? "" : `tabnext ${prev} |`;
    const nextCommand = prev === curr ? "" : `| tabnext ${curr + offset}`;

    runCommand(undefined, `${prevCommand} tabmove ${to < from ? "-" : "+"}${Math.abs(to - from)} ${nextCommand}`);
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
          if (!cmdline) onFocusEditor();
          runCommand(event, `emenu ${command.join(".")}`);
        }}>{ menu.name }</Item>
      );
    });
  }

  const items = options.ext_tabline ? tabs.map((tab, i) => {
    const icon = icons.find(icon => tab.name.match(icon.match))!;

    return {
      key: tab.tabId, tabId: tab.tabId, color: icon.color, active: tab.active, title: tab.name, font: icon.font, text: tab.name.replace(/.*\//, "…/"),
      onClick: (event: React.MouseEvent) => selectTab(event, tab.tabId),
      onClose: tabs.length > 1 ? (event: React.MouseEvent) => runCommand(event, `confirm tabclose ${i + 1}`) : undefined,
    };
  }) : [];

  return active && <>
    {tabSlot && createPortal(<TabsComponent items={items} onMove={onMove} onAdd={() => runCommand(undefined, "$tab split")} />, tabSlot)}
    {menuSlot && createPortal(renderSubmenu(menus, []), menuSlot)}
  </>;
}
