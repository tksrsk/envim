import React from "react";
import { ActionIcon, Menu } from "@mantine/core";

import { browserEvents, withId } from "envim/shared/common/events";
import type { IBrowserPassword } from "envim/shared/common/types/browser";

import { Emit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";
import { MenuComponent, MenuItemComponent, TreeMenuItemsComponent } from "envim/shared/renderer/menu";

type Item = IBrowserPassword & { name: string };
type Passwords = ReturnType<typeof usePasswords>;

export function usePasswords(tabId: number, url: string) {
  const [passwords, setPasswords] = React.useState<IBrowserPassword[]>([]);
  const host = URL.parse(url)?.host ?? "";
  const items = passwords.map(password => ({ ...password, name: `${password.host}/${password.user}` }));
  const current = items.filter(item => item.host === host);
  const others = items.filter(item => item.host !== host);

  React.useEffect(() => {
    void Emit.send(browserEvents.request.passwordList).then(list => list && setPasswords(list));
    Emit.on(browserEvents.notice.passwordChanged, setPasswords);
    return () => Emit.off(browserEvents.notice.passwordChanged, setPasswords);
  }, []);

  function edit(e: React.MouseEvent, item?: Item) {
    e.stopPropagation();
    void Emit.send(browserEvents.request.passwordEdit, item?.host ?? host, item?.user);
  }

  function render(item: Item, label: string) {
    return (
      <MenuItemComponent key={item.name} active={item.host === host} title="Shift+click to fill without signing in"
        rightSection={<ActionIcon title="Edit" onClick={e => edit(e, item)}><i>{uiIcons.edit}</i></ActionIcon>}
        onClick={e => void Emit.send(browserEvents.request.passwordFill, tabId, item.host, item.user, !e.shiftKey)}>
        {label}
      </MenuItemComponent>
    );
  }

  function content(query: string) {
    return <>
      {!query && current.length > 0 && <>
        <Menu.Label>{host}</Menu.Label>
        {current.map(item => render(item, item.user))}
        {others.length > 0 && <Menu.Divider />}
      </>}
      <TreeMenuItemsComponent items={query ? items : others} query={query} render={render} />
      {host && <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={e => edit(e)}>Add</MenuItemComponent>}
    </>;
  }

  return { tabId, count: current.length, content };
}

export function PasswordMenuComponent({ count, content }: Passwords) {
  return (
    <MenuComponent label={() => <ActionIcon color={count ? "blue" : "gray"} title="Passwords" aria-label="Passwords"><i>{uiIcons.password}</i></ActionIcon>}>
      {content}
    </MenuComponent>
  );
}

export function PasswordFieldMenuComponent({ tabId, content }: Passwords) {
  const [anchor, setAnchor] = React.useState<{ x: number; y: number; width: number; height: number }>();

  React.useEffect(() => {
    const event = withId(browserEvents.notice.passwordMenuRequested, tabId);

    Emit.on(event, setAnchor);
    return () => Emit.off(event, setAnchor);
  }, [tabId]);

  if (!anchor) return null;

  return (
    <MenuComponent key={`${anchor.x},${anchor.y}`} opened onClose={() => setAnchor(undefined)} label={() => null}
      targetStyle={{ position: "absolute", left: anchor.x, top: anchor.y, width: anchor.width, height: anchor.height, pointerEvents: "none" }}>
      {content}
    </MenuComponent>
  );
}
