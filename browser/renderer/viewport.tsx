import React from "react";
import { Menu } from "@mantine/core";

import { browserEvents } from "envim/shared/common/events";
import type { IBrowserViewport } from "envim/shared/common/types/browser";
import { Emit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";
import { MenuItemComponent, SubMenuComponent, TreeMenuItemsComponent } from "envim/shared/renderer/menu";

let deviceList: Promise<string[] | undefined> | undefined;

export function ViewportMenuComponent({ viewport, onSelect }: { viewport?: IBrowserViewport; onSelect: (device: string | null) => void }) {
  const [devices, setDevices] = React.useState<string[]>([]);
  const items = React.useMemo(() => {
    const portraits = devices.filter(device => !device.endsWith(" landscape"));
    const vendors = Map.groupBy(portraits, device => device.split(" ")[0]);
    return portraits.map(device => {
      const vendor = device.split(" ")[0];
      return { device, name: vendors.get(vendor)!.length > 1 ? `${vendor}/${device}` : device };
    });
  }, [devices]);
  const current = viewport?.device;
  const portrait = current?.replace(/ landscape$/, "");
  const rotated = current && (current === portrait ? `${current} landscape` : portrait);

  React.useEffect(() => {
    void (deviceList ??= Emit.send(browserEvents.request.deviceList)).then(devices => devices && setDevices(devices));
  }, []);

  return (
    <SubMenuComponent label="Viewport" leftSection={<i>󰄜</i>} active={!!viewport}>
      <TreeMenuItemsComponent items={items} query="" active={({ device }) => device === portrait} render={({ device }, label) => (
        <MenuItemComponent key={device} active={device === portrait} onClick={() => onSelect(device)}>{label}</MenuItemComponent>
      )} />
      <Menu.Divider />
      <MenuItemComponent disabled={!rotated || !devices.includes(rotated)} onClick={() => rotated && onSelect(rotated)}>Rotate</MenuItemComponent>
      <MenuItemComponent disabled={!viewport} leftSection={<i>{uiIcons.refresh}</i>} onClick={() => onSelect(null)}>Reset</MenuItemComponent>
    </SubMenuComponent>
  );
}
