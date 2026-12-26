import React from "react";
import { Accordion, Group, Text } from "@mantine/core";

interface Props {
  label: string;
  open?: boolean;
  icon?: React.ReactNode;
  badge?: string;
}

export function CollapseComponent({ label, open, icon, badge, children }: React.PropsWithChildren<Props>) {
  return (
    <Accordion className="envim-collapse" radius="sm" chevronSize={10} chevronIconSize={10} defaultValue={open ? "item" : null} keepMounted={false}>
      <Accordion.Item value="item">
        <Accordion.Control icon={icon}>
          <Group gap={4} wrap="nowrap">
            <Text component="span" inherit truncate flex={1} miw={0}>{label}</Text>
            {badge}
          </Group>
        </Accordion.Control>
        <Accordion.Panel>{children}</Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}
