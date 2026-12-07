import React from "react";
import { createPortal } from "react-dom";

import { IMenu } from "common/interface";

import { useEditor } from "renderer/context/editor";
import { useWorkspace } from "renderer/context/workspace";

import { useApp } from "renderer/context/app";
import { icons } from "renderer/utils/icons";

import { TabsComponent } from "renderer/components/tabline";
import { MenuComponent, SubMenuComponent, MenuItemComponent, MenuLabelComponent } from "renderer/components/menu";

export function NeovimTablineComponent({ onFocusEditor }: { onFocusEditor: () => void }) {
  const { options, mode, tabs, menus } = useEditor();
  const { active, emit } = useWorkspace();
  const { tabSlot, menuSlot, updateApp } = useApp();
  const [cwd, setCwd] = React.useState("");

  React.useEffect(() => {
    emit.on("neovim:cwd", setCwd);
    return () => emit.off("neovim:cwd", setCwd);
  }, []);

  React.useEffect(() => {
    active && updateApp(app => app.cwd === cwd ? app : { ...app, cwd });
  }, [active, cwd]);

  function runCommand(e: React.MouseEvent | undefined, command: string) {
    e?.stopPropagation();
    e?.preventDefault();

    emit.send("neovim:command", command);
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
          onFocusEditor();
          runCommand(event, `emenu ${command.join(".")}`);
        }}>{ menu.name }</Item>
      );
    });
  }

  const items = options.ext_tabline ? tabs.map((tab, i) => {
    const icon = icons.find(icon => tab.name.match(icon.match))!;

    return {
      key: i, color: icon.color, active: tab.active, title: tab.name, font: icon.font, text: tab.name.replace(/.*\//, "…/"),
      onClick: (event: React.MouseEvent) => runCommand(event, `tabnext ${i + 1}`),
      onClose: tabs.length > 1 ? (event: React.MouseEvent) => runCommand(event, `confirm tabclose ${i + 1}`) : undefined,
    };
  }) : [];

  return active && <>
    {tabSlot && createPortal(<TabsComponent items={items} onMove={onMove} onAdd={() => runCommand(undefined, "$tab split")} />, tabSlot)}
    {menuSlot && createPortal(renderSubmenu(menus, []), menuSlot)}
  </>;
}
