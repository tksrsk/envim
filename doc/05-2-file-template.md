# 5.2 File Template When Adding Components

When implementing a new component, follow this template. It has the order and the style of the existing components (type definitions, state, subscriptions, onXxx handlers, export function). `doc/04-directory-structure.md` tells where the file goes.

```tsx
// 1. Imports: packages, then definitions and types, then functions and components
import React from "react";
import { Button, Stack, Text } from "@mantine/core";

import { acpEvents } from "envim/shared/common/events";
import { IAcpSession } from "envim/shared/common/types/acp";

import { useWorkspace } from "envim/shared/renderer/workspace";

import { CollapseComponent } from "envim/shared/renderer/collapse";

// 2. Props type, exported only if reused
interface Props {
  title: string;
  onSelect: (id: string) => void;
}

// 3. State type (named 'State')
interface State {
  sessions: IAcpSession[];
  selected?: string;
}

// 4. Component function (export function, props typed)
export function SampleComponent({ title, onSelect }: Props) {
  // 4.1 Contexts and state
  const { emit } = useWorkspace();
  const [state, setState] = React.useState<State>({ sessions: [] });

  // 4.2 Subscriptions, always released again
  React.useEffect(() => {
    emit.on(acpEvents.notice.sessionUpdated, onAcpSessionUpdated);
    return () => emit.off(acpEvents.notice.sessionUpdated, onAcpSessionUpdated);
  }, [emit]);

  // 4.3 Handlers. The handler of an event is named after the event
  function onAcpSessionUpdated(selected: string | undefined, sessions: IAcpSession[]) {
    setState(state => ({ ...state, sessions, selected }));
  }

  function onSessionClick(id: string) {
    emit.send(acpEvents.request.sessionSwitch, id);
    onSelect(id);
  }

  // 4.4 UI
  return (
    <CollapseComponent label={title}>
      <Stack gap={4}>
        {state.sessions.length === 0 && <Text size="xs" c="dimmed">No sessions</Text>}
        {state.sessions.map(({ id, name }) => (
          <Button key={id} variant={id === state.selected ? "light" : "default"} onClick={() => onSessionClick(id)}>{name}</Button>
        ))}
      </Stack>
    </CollapseComponent>
  );
}
```

- Always define `Props` and `State` in this order. Never use `any` or ambiguous types.
- All event handlers MUST be named `onXxx`.
- Style with the props of Mantine and object styles. Shared classes are in `app/renderer/styles/`.
- Always use existing components (those of `shared/renderer/` and Mantine) when available.
- Always use the `export function` component format, and a name that ends with `Component`.
- A copy of a state that main owns is only replaced by an event or an answer of main (`doc/03-architecture-2-datastructures.md`).
