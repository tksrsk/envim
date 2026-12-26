import React from "react";
import { ActionIcon, CloseButton, Group, Stack, Text } from "@mantine/core";

import { maskValues } from "envim/shared/common/connectionuri";
import { appEvents, neovimEvents } from "envim/shared/common/events";
import { IMessage } from "envim/shared/common/types/neovim";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { useEditor } from "envim/neovim/renderer/editorcontext";
import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";
import { useApp } from "envim/shared/renderer/appcontext";

import { trackMenu } from "envim/shared/renderer/menu";
import { Emit } from "envim/shared/renderer/emit";
import { notificates, uiIcons } from "envim/shared/renderer/icons";

interface States {
  messages: IMessage[];
  notifications: IMessage[];
  mode?: IMessage;
  command?: IMessage;
  ruler?: IMessage;
}

export function MessagesComponent() {
  const { options } = useEditor();
  const { active, emit, highlights } = useNeovimWorkspace();
  const { debugFilter, history: open, updateApp } = useApp();
  const [state, setState] = React.useState<States>({ messages: [], notifications: [] });
  const { messages, notifications, mode, command, ruler } = state;
  const list = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    emit.on(neovimEvents.notice.messageShown, onNeovimMessageShown);
    emit.on(neovimEvents.notice.messageHistoryAdded, onNeovimMessageHistoryAdded);
    emit.on(neovimEvents.notice.messageModeChanged, onNeovimMessageModeChanged);
    emit.on(neovimEvents.notice.messageCommandChanged, onNeovimMessageCommandChanged);
    emit.on(neovimEvents.notice.messageRulerChanged, onNeovimMessageRulerChanged);
    emit.on(appEvents.local.debugFilterReply, onAppDebugFilterReply);
    return () => {
      emit.off(neovimEvents.notice.messageShown, onNeovimMessageShown);
      emit.off(neovimEvents.notice.messageHistoryAdded, onNeovimMessageHistoryAdded);
      emit.off(neovimEvents.notice.messageModeChanged, onNeovimMessageModeChanged);
      emit.off(neovimEvents.notice.messageCommandChanged, onNeovimMessageCommandChanged);
      emit.off(neovimEvents.notice.messageRulerChanged, onNeovimMessageRulerChanged);
      emit.off(appEvents.local.debugFilterReply, onAppDebugFilterReply);
    };
  }, [emit]);

  React.useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [open, messages]);

  React.useEffect(() => {
    if (!active || !debugFilter) return;

    function onAppIpcTraced(direction: "send" | "receive", event: string, ...args: unknown[]) {
      if (!debugFilter?.test(`${direction} ${event}`)) return;

      const message: IMessage = {
        kind: "debug",
        contents: [
          direction === "send" ? { hl: "ui:yellow", content: `[ 󰕒${event} ]` } : { hl: "ui:blue", content: `[ 󰇚 ${event} ]` },
          { hl: "0", content: `\n${JSON.stringify(maskValues(args), null, 2)}` },
        ],
      };
      emit.share(neovimEvents.notice.messageHistoryAdded, [message], false);
    }

    Emit.on(appEvents.local.ipcTraced, onAppIpcTraced);
    return () => Emit.off(appEvents.local.ipcTraced, onAppIpcTraced);
  }, [active, emit, debugFilter]);

  function onDebugFilterOpen() {
    emit.share(appEvents.local.workspaceFormRequested, {
      title: `${uiIcons.debug} Debug`,
      schema: schema.object({ filter: schema.string("Event name", { description: "Regular expression; leave empty to stop" }) }),
      values: { filter: debugFilter?.source ?? "" },
      actions: [{ action: "apply", name: "Apply", color: "blue", font: uiIcons.accept, submit: true }],
      reply: { event: appEvents.local.debugFilterReply, via: "share" },
    } satisfies IFormRequest);
  }

  function onAppDebugFilterReply(action?: string, values?: { filter?: string }) {
    if (action !== "apply") return;

    const filter = values?.filter;

    try {
      const debugFilter = filter ? new RegExp(filter) : undefined;
      updateApp(app => ({ ...app, debugFilter }));
    } catch (error) {
      if (error instanceof Error) {
        emit.share(neovimEvents.notice.messageHistoryAdded, [{ kind: "debug", contents: [{ hl: "ui:red", content: error.message }] }], false);
      }
    }
  }

  function onNeovimMessageShown(notifications: IMessage[]) {
    setState(state => ({ ...state, notifications }));
  }

  function onClose() {
    updateApp(app => ({ ...app, history: false }));
  }

  function onNeovimMessageHistoryAdded(incoming: IMessage[], replace: boolean) {
    setState(state => {
      const history = replace ? [] : [...state.messages];
      for (const message of incoming) {
        const last = message.append && history.pop();
        history.push(last ? { ...message, contents: [...last.contents, ...message.contents] } : message);
      }
      return { ...state, messages: history.slice(-1000) };
    });
  }

  function onNeovimMessageModeChanged(message: IMessage) {
    setState(state => ({ ...state, mode: message.contents.length ? message : undefined }));
  }

  function onNeovimMessageCommandChanged(message: IMessage) {
    setState(state => ({ ...state, command: message.contents.length ? message : undefined }));
  }

  function onNeovimMessageRulerChanged(message: IMessage) {
    setState(state => ({ ...state, ruler: message.contents.length ? message : undefined }));
  }

  const { background, color } = highlights.style("0");
  const surfaceStyle = { background, color };

  const status = (mode || command || ruler) && (
    <div className="envim-message-status" style={open ? undefined : surfaceStyle}>
      {mode && <MessageComponent message={mode} singleLine />}
      {command && <MessageComponent message={command} singleLine />}
      {ruler && <MessageComponent message={ruler} singleLine />}
    </div>
  );

  if (!open) {
    return (status || (options.ext_messages && notifications.length > 0)) && (
      <Stack gap={2} className="envim-notifications">
        {options.ext_messages && notifications.map((message, i) => (
          <div key={i} className="envim-notification" style={surfaceStyle}><MessageComponent message={message} collapsible /></div>
        ))}
        {status}
      </Stack>
    );
  }

  return (
    <div ref={trackMenu} role="region" aria-label="Message history" className="envim-history-panel" style={surfaceStyle}
      onKeyDown={e => e.key === "Escape" && onClose()}>
      <Group className="envim-history-header" justify="space-between" wrap="nowrap">
        <Text fw={600} size="sm">Message history</Text>
        <Group gap={4} wrap="nowrap">
          <ActionIcon size="xs" color="green" variant={debugFilter ? "light" : "subtle"} title="Debug filter" aria-label="Debug filter"
            onClick={onDebugFilterOpen}>
            <i aria-hidden="true">{uiIcons.debug}</i>
          </ActionIcon>
          <ActionIcon size="xs" color="red" variant="subtle" aria-label="Clear message history" title="Clear message history" disabled={!messages.length} onClick={() => setState(state => ({ ...state, messages: [] }))}>
            <i aria-hidden="true"></i>
          </ActionIcon>
          <CloseButton size="xs" aria-label="Close message history" title="Close message history" onClick={onClose} />
        </Group>
      </Group>
      <div ref={list} className="envim-history-list">
        {messages.length === 0 && <Text size="sm" c="dimmed" px={8} py={6}>No messages</Text>}
        {messages.map((message, i) => (
          <div key={i} className="envim-history-item">
            <MessageComponent message={message} />
          </div>
        ))}
      </div>
      {status}
    </div>
  );
}

function getNotificate(kind: string) {
  return notificates.find(icon => icon.kinds.includes(kind)) || { font: "󱈸", color: "gray" };
}

interface MessageProps {
  message: IMessage;
  collapsible?: boolean;
  singleLine?: boolean;
}

interface MessageStates {
  open: boolean;
}

function MessageComponent(props: MessageProps) {
  const { highlights } = useNeovimWorkspace();
  const { collapsible = false, singleLine = false } = props;
  const [state, setState] = React.useState<MessageStates>({ open: true });
  const { font, color } = getNotificate(props.message.kind);
  const background = highlights.color("0", "background");

  function onHistoryToggle() {
    setState(state => ({ ...state, open: !state.open }));
  }

  function contentStyle(hl: string) {
    if (hl.startsWith("ui:")) {
      return { color: `var(--mantine-color-${hl.slice(3)}-text)` };
    }

    const style = highlights.style(hl);
    return { ...style, background: style.background === background ? undefined : style.background };
  }

  return (
    <div className="envim-message" data-collapsible={collapsible || undefined} onClick={collapsible ? onHistoryToggle : undefined}>
      <i className="envim-message-icon" style={{ color: `var(--mantine-color-${color}-text)` }}>{font}</i>
      <div className="selectable envim-message-body" style={{ whiteSpace: singleLine || (collapsible && !state.open) ? "nowrap" : "pre-wrap" }}>
        <div className="envim-message-text">
          {props.message.contents.map(({hl, content}, i) => <span style={contentStyle(hl)} key={i}>{ content }</span>)}
        </div>
      </div>
    </div>
  );
}
