import React from "react";
import { ActionIcon, Badge, Box, Button, Loader, Text } from "@mantine/core";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { IAcpSession } from "envim/shared/common/types/acp";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { uiIcons } from "envim/shared/renderer/icons";
import { useWorkspace } from "envim/shared/renderer/workspace";

import { MenuComponent, SubMenuComponent, MenuItemComponent } from "envim/shared/renderer/menu";
import { sessionMark } from "envim/acp/renderer/status";

interface Props {
  capabilities?: AcpSDK.SessionCapabilities | null;
  sessionId?: string;
  session: IAcpSession | null;
  sessions: IAcpSession[];
}

function sessionForm(session: IAcpSession, capabilities: Props["capabilities"]): IFormRequest<"workspace"> {
  const fields = {
    ...(capabilities?.title && { title: schema.string(session.name, { description: "Enter a new title to rename the session, or to name the fork when Fork is checked" }) }),
    ...(capabilities?.fork && { fork: schema.boolean("Fork") }),
    ...(capabilities?.archive && { archived: schema.boolean("Archived") }),
  };
  const editable = Object.keys(fields).length > 0;

  return {
    title: `${uiIcons.edit} Edit session`,
    schema: editable ? schema.object(fields) : undefined,
    values: { title: "", fork: false, archived: !!session.archived },
    actions: [
      ...(editable ? [{ action: "save", name: "Save", color: "green", font: uiIcons.save, submit: true }] : []),
      ...(capabilities?.close && session.loaded ? [{ action: "close", name: "Stop", color: "orange", font: uiIcons.stop }] : []),
      ...(capabilities?.delete ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
    ],
    reply: { event: acpEvents.request.sessionReply, via: "send", args: [session.id] },
  };
}

export function SessionMenuComponent({ capabilities, sessionId, session, sessions }: Props) {
  const { emit } = useWorkspace();

  function onAcpSessionCreate() {
    emit.send(acpEvents.request.sessionCreate);
  }

  function onAcpSessionSwitch(sessionId: string) {
    emit.send(acpEvents.request.sessionSwitch, sessionId);
  }

  function onAcpSessionEdit(e: React.MouseEvent, form: IFormRequest<"workspace">) {
    e.stopPropagation();
    emit.share(appEvents.local.workspaceFormRequested, form);
  }

  function renderSessionItem(session: IAcpSession) {
    const form = sessionForm(session, capabilities);
    const mark = sessionMark(session);

    return (
      <MenuItemComponent key={session.id} active={sessionId === session.id} onClick={() => onAcpSessionSwitch(session.id)}
        leftSection={<Box component="span" w="1em" display="inline-flex" style={{ justifyContent: "center" }}>
          {mark === "running" ? (
            <Box component="span" role="img" aria-label="Running" title="Running">
              <Loader size="1em" aria-hidden="true" />
            </Box>
          ) : mark === "waiting" ? (
            <Box component="span" role="img" aria-label="Waiting for input" title="Waiting for input" c="yellow">
              <i aria-hidden="true">{uiIcons.pending}</i>
            </Box>
          ) : mark === "idle" ? (
            <Box component="i" role="img" aria-label="Idle" title="Idle" c="green">{uiIcons.connected}</Box>
          ) : null}
        </Box>}
        rightSection={<>
          {!!session.background?.length && <Badge size="xs" variant="light" title="Background work" leftSection={<i>{uiIcons.background}</i>}>{session.background.length}</Badge>}
          {form.actions.length > 0 && (
            <ActionIcon color="gray" title="Edit session" onClick={e => onAcpSessionEdit(e, form)}><i>{uiIcons.edit}</i></ActionIcon>
          )}
        </>}
      >
        <Text component="span" inherit truncate title={session.name}>{session.name}</Text>
      </MenuItemComponent>
    );
  }

  return (
    <MenuComponent trigger="click-hover" targetStyle={{ flex: "1 1 0", minWidth: 0 }} label={() => (
      <Button variant="subtle" color="gray" size="compact-xs" fw={500} data-hint-key="j" title={session?.name || "Select session"}
        rightSection={<span aria-hidden="true">▾</span>} style={{ flex: "1 1 0", minWidth: 0 }}
        styles={{ inner: { minWidth: 0 }, label: { minWidth: 0 } }}
      >
        <Text component="span" inherit truncate>{session?.name || "No active session"}</Text>
      </Button>
    )}>
      {sessions.filter(session => !session.subagent && !session.archived).map(renderSessionItem)}
      {capabilities?.archive && (
        <SubMenuComponent label="Archived" leftSection={<i>󰀼</i>}>
          {sessions.filter(session => !session.subagent && session.archived).map(renderSessionItem)}
        </SubMenuComponent>
      )}
      <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} title="New session" onClick={onAcpSessionCreate}>Add</MenuItemComponent>
    </MenuComponent>
  );
}
