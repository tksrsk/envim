import React from "react";
import { Box, Button, Group, Loader, Paper, Stack, Text, TextInput, VisuallyHidden } from "@mantine/core";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { IAcpRegistryAgent, IAcpStatus, IAcpSession } from "envim/shared/common/types/acp";

import { useWorkspace } from "envim/shared/renderer/workspace";
import { useFocus, FocusProvider } from "envim/navigation/renderer/focus";

import { useApp } from "envim/shared/renderer/appcontext";
import { usePaneMode } from "envim/navigation/renderer/panemode";
import { uiIcons } from "envim/shared/renderer/icons";

import { ComposerComponent, ComposerState, SuggestionState, chipProps } from "envim/acp/renderer/composer";
import { MessageKind, filterMessages, replaceMessage } from "envim/acp/renderer/conversation";
import { HeaderComponent } from "envim/acp/renderer/header";
import { MessageComponent, SessionPlanEntriesComponent, SessionPlansComponent, planProgress } from "envim/acp/renderer/message";
import { ElicitationComponent } from "envim/acp/renderer/elicitation";
import { UsageButtonComponent, UsageDrawerComponent, hasUsage } from "envim/acp/renderer/usage";
import { usePromptForm } from "envim/acp/renderer/promptform";
import { SearchState, useSearch } from "envim/acp/renderer/search";
import { SettingItem, SettingKey, authForm, changeSettingItem } from "envim/acp/renderer/settingform";
import { allSubagentsDone, initialStatus, isAuthenticating, isBusy, isConnected, isConnecting, isDisconnected, isRunning } from "envim/acp/renderer/status";
import { SubagentBreadcrumb, SubagentList, SubagentStripButton } from "envim/acp/renderer/subagent";
import { toSubagentRow } from "envim/acp/renderer/subagentrow";
import { useSubagentViewing } from "envim/acp/renderer/viewing";

interface State extends ComposerState, SearchState {
  status: IAcpStatus;
  sessions: IAcpSession[];
  messages: AcpSDK.SessionNotification[];
  session: IAcpSession | null;
  scroll: boolean;
}

const styles: { [k: string]: React.CSSProperties } = {
  panel: {
    flex: "1 1 auto",
    minWidth: 0,
    fontSize: "var(--mantine-font-size-xs)",
  },
  invisible: {
    display: "none",
  },
};

export function AcpComponent() {
  const { acp: { visible, registry }, updateApp } = useApp();
  const { active: workspaceActive, emit } = useWorkspace();
  const [state, setState] = React.useState<State>({
    status: initialStatus,
    sessions: [],
    messages: [],
    input: "",
    search: { query: "", highlight: false, active: 0, ranges: [] },
    session: null,
    scroll: false,
    files: [],
    attachments: [],
  });

  const scroll = React.useRef<HTMLDivElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const { active, layers } = useFocus();
  const main = active === textarea.current ? "input" : active === searchInput.current ? "search" : "blur";

  const [suggestion, setSuggestion] = React.useState<SuggestionState>({ index: 0, dismissed: false });
  const [drawer, setDrawer] = React.useState<"background" | "plans" | "usage" | "subagents">();
  React.useEffect(() => { if (drawer === "usage") emit.send(acpEvents.request.quotaRefresh); }, [drawer]);

  const { subagents, viewingId, openChild, back, announcement, onKeyDown, messageCleared } = useSubagentViewing({
    rootId: state.status.sessionId, sessions: state.sessions, panel, scroll,
    // Going back from a subagent closes the list of the subagents when all of them are done.
    onBack: subagents => setDrawer(drawer => drawer === "subagents" && allSubagentsDone(subagents) ? undefined : drawer),
  });
  const subagentsDone = allSubagentsDone(subagents);
  const wasDone = React.useRef(subagentsDone);

  // The list closes when the last subagent is gone, and when all of them became done while no subagent is viewed.
  React.useEffect(() => {
    const finished = subagentsDone && !wasDone.current;
    wasDone.current = subagentsDone;
    setDrawer(drawer => drawer === "subagents" && (!subagents.length || (finished && !viewingId)) ? undefined : drawer);
  }, [subagentsDone, subagents.length, viewingId]);

  // A search belongs to the conversation that it was made in.
  React.useEffect(() => {
    setState(state => state.search.highlight ? { ...state, search: { ...state.search, highlight: false } } : state);
  }, [viewingId]);

  React.useEffect(() => {
    emit.on(acpEvents.notice.fileAdded, onAcpFileAdded);
    emit.on(acpEvents.notice.messageAdded, onAcpMessageAdded);
    emit.on(acpEvents.notice.messageReplaced, onAcpMessageReplaced);
    emit.on(acpEvents.notice.messageCleared, onAcpMessageCleared);
    emit.on(acpEvents.notice.sessionUpdated, onAcpSessionUpdated);
    emit.on(acpEvents.notice.statusChanged, onAcpStatusChanged);
    emit.on(acpEvents.local.settingReply, onAcpSettingReply);

    return () => {
      emit.off(acpEvents.notice.fileAdded, onAcpFileAdded);
      emit.off(acpEvents.notice.messageAdded, onAcpMessageAdded);
      emit.off(acpEvents.notice.messageReplaced, onAcpMessageReplaced);
      emit.off(acpEvents.notice.messageCleared, onAcpMessageCleared);
      emit.off(acpEvents.notice.sessionUpdated, onAcpSessionUpdated);
      emit.off(acpEvents.notice.statusChanged, onAcpStatusChanged);
      emit.off(acpEvents.local.settingReply, onAcpSettingReply);
    };
  }, []);

  React.useEffect(() => {
    state.messages.length && !state.scroll && !viewingId && scrollToBottom();
  }, [state.messages]);

  React.useEffect(() => {
    if (!visible || viewingId) return;

    isDisconnected(state.status) || scrollToBottom();
  }, [visible]);

  React.useEffect(() => {
    if (!visible || !workspaceActive || registry) return;

    void emit.send(acpEvents.request.registryList).then(registry => registry && updateApp(app => ({ ...app, acp: { ...app.acp, registry } })));
  }, [visible, workspaceActive, registry]);

  useSearch(state, scroll, setState);
  usePromptForm(state.status);

  function onAcpFileAdded(file: string) {
    setState(state => ({
      ...state,
      files: [ ...state.files.filter(f => f !== file), file ]
    }));
  }

  function onAcpMessageAdded(message: AcpSDK.SessionNotification) {
    setState(state => ({
      ...state,
      messages: filterMessages(state.messages, message, state.status.protocolVersion === 2)
    }));
  }

  function onAcpMessageReplaced(sessionId: string, kind: MessageKind, messageId: string, content: AcpSDK.ContentBlock[]) {
    setState(state => ({ ...state, messages: replaceMessage(state.messages, sessionId, kind, messageId, content) }));
  }

  function onAcpMessageCleared(sessionIds: string[]) {
    const ids = new Set(sessionIds);
    setState(state => ({ ...state, messages: state.messages.filter(message => !ids.has(message.sessionId)) }));
    messageCleared(sessionIds);
  }

  function onAcpSessionUpdated(sessionId: string | undefined, sessions: IAcpSession[]) {
    setState(state => {
      const session = sessions.find(s => s.id === sessionId) || null;
      const deletedSessionIds = state.sessions.map(s => s.id).filter(id => !sessions.some(ns => ns.id === id));
      const messages = deletedSessionIds.length > 0
        ? state.messages.filter(message => !deletedSessionIds.includes(message.sessionId))
        : state.messages;

      return { ...state, sessions, session, messages };
    });
  }

  function onAcpStatusChanged(status: IAcpStatus) {
    setState(state => ({ ...state, status }));
  }

  function scrollToBottom() {
    scroll.current?.scrollIntoView({ behavior: "smooth" });
  }

  function onContainerScroll(e: React.UIEvent) {
    const el = e.currentTarget;
    setState(state => ({ ...state, scroll: el.scrollHeight - el.scrollTop - el.clientHeight > 5 }));
  }

  function onAcpSettingReply(key: SettingKey, index: number | undefined, action?: string, item?: SettingItem) {
    if (action !== "delete" && (action !== "save" || !item)) return;

    const updated = updateApp(app => ({ ...app, setting: changeSettingItem(app.setting, key, index, action === "save" ? item : undefined) }));
    if (updated && action === "save" && key === "customs" && item && "package" in item) onAcpAgentStart(item);
  }

  function onAcpAuthenticate(method: AcpSDK.AuthMethod) {
    const form = authForm(method);

    if (form) {
      emit.share(appEvents.local.workspaceFormRequested, form);
    } else {
      emit.send(acpEvents.request.authAuthenticate, method.id);
    }
  }

  function onAcpAgentStart(agent: IAcpRegistryAgent) {
    emit.send(acpEvents.request.agentStart, agent);
  }

  function onAcpPromptCancel() {
    if (!isBusy(state.status)) {
      return;
    }

    emit.send(acpEvents.request.promptCancel, state.status.sessionId!);
  }

  React.useLayoutEffect(() => {
    if (!layers || !visible || !workspaceActive || !panel.current) return;
    const current = {
      panel: panel.current, messages: () => scroll.current?.parentElement,
      search: onSearchInput,
      find: (step: 1 | -1) => { if (state.search.query) onSearch(state.search.active + step); },
      clearSearch: () => { if (state.search.highlight) clearSearch(); else if (viewingId) back(); },
    };
    layers.acp = current;
    return () => { if (layers.acp === current) layers.acp = undefined; };
  });

  function setComposer(change: (state: ComposerState) => Partial<ComposerState>) {
    setState(state => ({ ...state, ...change(state) }));
  }

  function onSearchInput() {
    searchInput.current?.focus();
  }

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["Enter", "Escape"].includes(e.key)) return;

    e.preventDefault();
    e.key === "Enter" && setState(state => ({ ...state, search: { ...state.search, highlight: true, active: 0 } }));
    layers?.normal.current?.focus();
  }

  function onSearch(active: number) {
    setState(s => ({ ...s, search: { ...s.search, highlight: true, active } }));
  }

  function clearSearch() {
    setState(s => ({ ...s, search: { ...s.search, highlight: false } }));
  }

  const sessionsById = React.useMemo(() => new Map(state.sessions.map(session => [session.id, session])), [state.sessions]);
  const viewed = viewingId ? sessionsById.get(viewingId) : undefined;

  function stripButtonProps(name: NonNullable<typeof drawer>, title: string) {
    return {
      ...chipProps(drawer === name), title, "aria-expanded": drawer === name,
      onClick: () => setDrawer(drawer === name ? undefined : name),
    };
  }

  const stripRunning = isRunning(state.status, state.session);
  const backgroundCount = state.session?.background?.length ?? 0;
  const usage = hasUsage(state.session?.usage, state.status.quota);
  const plan = state.session ? planProgress(state.session) : { entries: [], completed: 0 };

  return (
    <FocusProvider targets={[textarea, searchInput]} layer={visible && workspaceActive ? "secondary" : undefined}>
      <Stack ref={panel} className="acp-panel" gap={8} p={8} bg="var(--mantine-color-body)" style={visible ? styles.panel : styles.invisible}>

        <HeaderComponent status={state.status} session={state.session} sessions={state.sessions} onAgentStart={onAcpAgentStart} onSearch={onSearchInput} />

        <MessagesFrameComponent pane={panel} disabled={!visible || !workspaceActive} search={main === "search"} onKeyDown={onKeyDown}>
          {isAuthenticating(state.status) ? (
            <Stack align="center" justify="center" gap={4} p="md" style={{ flex: 1 }}>
              <Text size="xs">Authentication in progress</Text>
              {!state.status.agent?.auth && state.status.initialize?.authMethods?.map(method => (
                <Button key={method.id} variant="light" color="cyan" size="xs" leftSection={<i>󰌆</i>}
                  onClick={() => onAcpAuthenticate(method)}
                >
                  {method.name}
                </Button>
              ))}
            </Stack>
          ) : state.status.sessionId ? (
            <>
              {viewed && <SubagentBreadcrumb name={viewed.name} reason={toSubagentRow(viewed, undefined).reason} onBack={back} />}
              <Stack gap={0} p={6} style={{ flex: "1 1 auto", overflow: "auto" }} onScroll={onContainerScroll}>
                {viewed?.subagent?.description && <Text size="xs" c="dimmed">{viewed.subagent.description}</Text>}
                {viewed && <SessionPlansComponent session={viewed} />}
                <MessageComponent messages={state.messages} sessionId={viewingId ?? state.status.sessionId} sessions={sessionsById} onOpen={openChild} />
                {!viewingId && state.session?.queued?.map(entry => (
                  <Paper key={entry.id} className="acp-user-prompt" p="7px 9px" radius={4} bg="var(--mantine-color-cyan-light)" style={{ opacity: .5 }}>
                    <Text size="xs" c="dimmed"><i>{uiIcons.pending}</i> Queued</Text>
                    <Text inherit style={{ whiteSpace: "pre-wrap" }}>{entry.text}</Text>
                  </Paper>
                ))}

                <div ref={scroll} />
              </Stack>
              <Group className="acp-search" data-visible={state.search.highlight || undefined} gap={4} wrap="nowrap">
                <TextInput ref={searchInput} size="xs" placeholder="Search messages..." leftSection={<i>{uiIcons.search}</i>} value={state.search.query}
                  onFocus={e => e.currentTarget.select()} onKeyDown={onSearchKeyDown}
                  onChange={e => { const query = e.currentTarget.value; setState(state => ({ ...state, search: { ...state.search, query, highlight: false } })); }} />
                {state.search.highlight && <Text size="xs" c="orange">{state.search.ranges.length ? `${state.search.active + 1}/${state.search.ranges.length}` : "0"}</Text>}
              </Group>
            </>
          ) : isConnecting(state.status) ? (
            <Stack align="center" justify="center" gap={4} p="md" style={{ flex: 1 }}>
              <Loader size="sm" />
              <Text size="xs" c="dimmed">Connecting to {state.status.agent?.name}</Text>
            </Stack>
          ) : (
            <Text size="xs" c="dimmed" m="auto">No active session</Text>
          )}
        </MessagesFrameComponent>

        {state.status.elicitation && (
          <ElicitationComponent key={state.status.elicitation.requestId} request={state.status.elicitation} />
        )}
        {(stripRunning || backgroundCount > 0 || plan.entries.length > 0 || subagents.length > 0 || usage) && (
          <Group gap={4} wrap="nowrap" px={2} className="acp-status-strip">
            {stripRunning && <Loader size="1em" aria-label="Running" />}
            {backgroundCount > 0 && <Button {...stripButtonProps("background", "Background work")} leftSection={<i>{uiIcons.background}</i>}>{backgroundCount}</Button>}
            {plan.entries.length > 0 && <Button {...stripButtonProps("plans", "Plans")} leftSection={<i>{uiIcons.plan}</i>}>{plan.completed}/{plan.entries.length}</Button>}
            <SubagentStripButton sessions={subagents} {...stripButtonProps("subagents", "Subagents")} />
            <Box flex={1} />
            {usage && <UsageButtonComponent usage={state.session?.usage} quota={state.status.quota} {...stripButtonProps("usage", "Usage")} />}
          </Group>
        )}
        {drawer === "background" && backgroundCount > 0 && (
          <Paper withBorder radius="md" p={6}>
            <Text size="xs" fw={500}>Background work</Text>
            {state.session!.background!.map(item => (
              <Group key={JSON.stringify([item.type, item.id])} gap={4} justify="space-between" wrap="nowrap">
                <Text size="xs" truncate flex={1}>{item.label}</Text>
                {item.cancel && <Button size="compact-xs" variant="subtle" aria-label={`Stop ${item.label}`} onClick={() =>
                  emit.send(acpEvents.request.backgroundCancel, state.session!.id, item.type as "terminal" | "tool_call", item.id)}>Stop</Button>}
              </Group>
            ))}
          </Paper>
        )}
        {drawer === "usage" && usage && <UsageDrawerComponent usage={state.session?.usage} quota={state.status.quota} />}
        {drawer === "plans" && plan.entries.length > 0 && (
          <Paper withBorder radius="md" p={6} mah="30vh" style={{ overflowY: "auto" }}>
            <SessionPlanEntriesComponent session={state.session!} />
          </Paper>
        )}

        {drawer === "subagents" && subagents.length > 0 && (
          <Paper withBorder radius="md" p={6} mah="30vh" style={{ overflowY: "auto" }}>
            <SubagentList sessions={subagents} messages={state.messages} viewingId={viewingId} onOpen={openChild} />
          </Paper>
        )}

        {isConnected(state.status) && (
          <ComposerComponent status={state.status} session={state.session} state={state} setState={setComposer}
            suggestion={suggestion} setSuggestion={setSuggestion} textarea={textarea} focused={main === "input"}
            onLeave={() => layers?.normal.current?.focus()} onCancel={onAcpPromptCancel} />
        )}

        <VisuallyHidden role="status" aria-live="polite" aria-atomic="true">{announcement}</VisuallyHidden>

      </Stack>
    </FocusProvider>
  );
}

function MessagesFrameComponent({ pane, disabled, search, onKeyDown, children }: {
  pane: React.RefObject<HTMLDivElement | null>;
  disabled: boolean;
  search: boolean;
  onKeyDown: (e: React.KeyboardEvent) => void;
  children: React.ReactNode;
}) {
  const mode = usePaneMode(pane, disabled);

  return (
    <Paper withBorder radius="md" className="acp-messages" data-mode={search ? "orange" : mode ?? "default"} onKeyDown={onKeyDown} style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", position: "relative" }}>
      {children}
    </Paper>
  );
}
