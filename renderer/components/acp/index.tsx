import React from "react";
import { ActionIcon, Alert, Badge, Box, Button, CloseButton, Group, Loader, Menu, Paper, Popover, RingProgress, Stack, Text, Textarea, TextInput, UnstyledButton } from "@mantine/core";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { ISetting, IAcpRegistryAgent, IAcpStatus, IAcpSession } from "common/interface";
import { IFormRequest, schema } from "common/schema";

import { useWorkspace } from "renderer/context/workspace";
import { useFocus, FocusProvider } from "renderer/context/focus";

import { useApp } from "renderer/context/app";
import { uiIcons } from "renderer/utils/icons";

import { MenuComponent, SubMenuComponent, MenuItemComponent, TreeMenuItems, trackMenu } from "renderer/components/menu";
import { AgentIcon, MessageComponent, SessionPlanEntries, planProgress } from "renderer/components/acp/message";
import { McpAppsComponent, useMcpApps } from "renderer/components/acp/app";
import { ElicitationComponent } from "renderer/components/acp/elicitation";

interface State {
  status: IAcpStatus;
  notice?: AcpSDK.Notice;
  sessions: IAcpSession[];
  messages: AcpSDK.SessionNotification[];
  input: string;
  promptContext?: { label: string; value: string; skill?: string };
  session: IAcpSession | null;
  scroll: boolean;
  files: string[];
  attachments: Extract<AcpSDK.ContentBlock, { type: "image" | "resource" }>[];
  search: { query: string; highlight: boolean; active: number; ranges: Range[] };
}

const styles: { [k: string]: React.CSSProperties } = {
  command: {
    position: "absolute",
    width: 0,
    height: 0,
    padding: 0,
    border: 0,
    opacity: 0,
    outline: "none",
  },
  panel: {
    flex: "1 1 auto",
    minWidth: 0,
    fontSize: "var(--mantine-font-size-xs)",
  },
  invisible: {
    display: "none",
  },
};

type SettingItem = ISetting["acp"]["customs" | "mcpServers"][number];

export function AcpComponent() {
  const { setting: { acp }, acp: visible, registry, updateApp } = useApp();
  const { active: workspaceActive, emit } = useWorkspace();
  const [state, setState] = React.useState<State>({
    status: { status: "disconnected" },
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
  const command = React.useRef<HTMLInputElement>(null);
  const textarea = React.useRef<HTMLTextAreaElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const { active } = useFocus();
  const main = active === command.current ? "normal" : active === textarea.current ? "input" : active === searchInput.current ? "search" : "blur";
  const color = { normal: "green", search: "orange" }[main as string] || "default";

  const [suggestion, setSuggestion] = React.useState(0);
  const [drawer, setDrawer] = React.useState<"background" | "plans" | "apps">();
  const mcpApps = useMcpApps(state.status.sessionId);
  const [suggestionsDismissed, setSuggestionsDismissed] = React.useState(false);
  const suggestionsId = React.useId();
  const sessionCapabilities = state.status.initialize?.agentCapabilities?.sessionCapabilities;
  const queueable = state.status.protocolVersion === 2 && state.status.status === "processing";
  const hasPrompt = !!(state.input.trim() || state.promptContext || state.files.length || state.attachments.length);
  const commandPrefix = state.input.match(/^\/(\S*)$/)?.[1];
  const commandSuggestions = commandPrefix !== undefined && !state.promptContext && (state.status.status !== "processing" || queueable)
    ? (state.session?.commands ?? []).filter(command => command.name.toLowerCase().startsWith(commandPrefix.toLowerCase()))
    : [];
  const showCommandSuggestions = main === "input" && !suggestionsDismissed && commandSuggestions.length > 0;
  const selectedSuggestion = Math.min(suggestion, commandSuggestions.length - 1);

  React.useEffect(() => {
    emit.on("acp:file:add", onAcpFileAdd);
    emit.on("acp:prompt:context", onSetPromptContext);
    emit.on("acp:message:added", onAcpMessageAdded);
    emit.on("acp:message:replace", onAcpMessageReplace);
    emit.on("acp:messages:reset", onAcpMessagesReset);
    emit.on("acp:session:update", onAcpSessionUpdate);
    emit.on("acp:notice:changed", onAcpNoticeChanged);
    emit.on("acp:status:changed", onAcpStatusChanged);
    emit.on("acp:setting:save", onAcpSettingSave);

    return () => {
      emit.off("acp:file:add", onAcpFileAdd);
      emit.off("acp:prompt:context", onSetPromptContext);
      emit.off("acp:message:added", onAcpMessageAdded);
      emit.off("acp:message:replace", onAcpMessageReplace);
      emit.off("acp:messages:reset", onAcpMessagesReset);
      emit.off("acp:session:update", onAcpSessionUpdate);
      emit.off("acp:notice:changed", onAcpNoticeChanged);
      emit.off("acp:status:changed", onAcpStatusChanged);
      emit.off("acp:setting:save", onAcpSettingSave);
    };
  }, []);

  React.useEffect(() => {
    state.messages.length && !state.scroll && scrollTo("bottom");
  }, [state.messages]);

  React.useEffect(() => {
    if (!visible) return;

    state.status.status !== "disconnected" && scrollTo("bottom");
    workspaceActive && command.current?.focus();
  }, [visible]);

  React.useEffect(() => {
    if (!visible || !workspaceActive || registry) return;

    void emit.send<IAcpRegistryAgent[] | undefined>("acp:registry").then(registry => registry && updateApp(app => ({ ...app, registry })));
  }, [visible, workspaceActive, registry]);

  React.useEffect(() => {
    CSS.highlights.delete("search-all");
    CSS.highlights.delete("search-active");

    const container = scroll.current?.parentElement;

    if (!state.search.highlight || !container) return;

    const ranges: Range[] = [];

    if (state.search.query) {
      const regex = new RegExp(state.search.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
        acceptNode: node => getComputedStyle(node.parentElement as HTMLElement).userSelect === "none"
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
      });
      let node: Text | null;

      while ((node = walker.nextNode() as Text | null)) {
        for (const match of node.data.matchAll(regex)) {
          const range = new Range();
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          ranges.push(range);
        }
      }
    }

    const active = ranges.length ? ((state.search.active % ranges.length) + ranges.length) % ranges.length : 0;
    const range = ranges[active];

    setState(state => ({ ...state, search: { ...state.search, ranges, active } }));

    if (range) {
      CSS.highlights.set("search-all", new Highlight(...ranges));
      CSS.highlights.set("search-active", new Highlight(range));

      const element = range.startContainer.parentElement as HTMLElement;
      const target = element.closest<HTMLElement>("p, pre, li, td, th, h1, h2, h3, h4, h5, h6") || element;

      target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      target.animate([{ backgroundColor: "var(--mantine-color-orange-light)" }, {}], { duration: 1200, easing: "ease-out" });
    }
  }, [state.search.query, state.search.active, state.search.highlight]);

  function onAcpFileAdd(file: string) {
    setState(state => ({
      ...state,
      files: [ ...state.files.filter(f => f !== file), file ]
    }));
  }

  function onSetPromptContext(context?: State["promptContext"]) {
    setState(state => ({ ...state, promptContext: context }));
  }

  function onAcpMessageAdded(message: AcpSDK.SessionNotification) {
    setState(state => ({
      ...state,
      messages: filterMessages(state.messages, message, state.status.protocolVersion === 2)
    }));
  }

  function onAcpMessageReplace(sessionId: string, kind: "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk",
    messageId: string, content: AcpSDK.ContentBlock[]) {
    setState(state => {
      const matches = (message: AcpSDK.SessionNotification) => message.sessionId === sessionId
        && message.update.sessionUpdate === kind && message.update.messageId === messageId;
      const index = state.messages.findIndex(matches);
      const messages = state.messages.filter(message => !matches(message));
      messages.splice(index < 0 ? messages.length : index, 0, ...content.map(block => ({
        sessionId, update: { sessionUpdate: kind, messageId, content: block },
      })));
      return { ...state, messages };
    });
  }

  function onAcpMessagesReset(sessionIds: string[]) {
    const ids = new Set(sessionIds);
    setState(state => ({ ...state, messages: state.messages.filter(message => !ids.has(message.sessionId)) }));
  }

  function onAcpSessionUpdate(sessionId: string, sessions: IAcpSession[]) {
    setState(state => {
      const session = sessions.find(s => s.id === sessionId) || null;
      const deletedSessionIds = state.sessions.map(s => s.id).filter(id => !sessions.some(ns => ns.id === id));
      const messages = deletedSessionIds.length > 0
        ? state.messages.filter(message => !deletedSessionIds.includes(message.sessionId))
        : state.messages;

      return { ...state, sessions, session, messages };
    });
  }

  function onAcpNoticeChanged(notice?: AcpSDK.Notice) {
    setState(state => ({ ...state, notice }));
  }

  function onAcpStatusChanged(status: IAcpStatus) {
    setState(state => ({ ...state, status }));
  }

  function filterMessages(messages: AcpSDK.SessionNotification[], curr: AcpSDK.SessionNotification, replaceTool: boolean): AcpSDK.SessionNotification[] {
    const update = curr.update;

    if (update.sessionUpdate === "session_message" || update.sessionUpdate === "session_message_chunk") {
      const index = messages.findIndex(msg => msg.sessionId === curr.sessionId
        && msg.update.sessionUpdate === "session_message" && msg.update.messageId === update.messageId);
      const previous = messages[index]?.update;
      const base = previous?.sessionUpdate === "session_message" ? previous : undefined;
      let merged: AcpSDK.SessionMessage & { sessionUpdate: "session_message" };
      if (update.sessionUpdate === "session_message_chunk") {
        const content = [...(base?.content ?? [])];
        const last = content.at(-1);
        if (last?.type === "text" && update.content.type === "text") {
          content[content.length - 1] = { ...last, text: last.text + update.content.text };
        } else {
          content.push(update.content);
        }
        merged = { ...base, sessionUpdate: "session_message", messageId: update.messageId, content };
      } else {
        merged = { ...base, ...update };
      }
      const notification = { ...curr, update: merged };
      return index < 0 ? [...messages, notification] : messages.map((msg, i) => i === index ? notification : msg);
    }

    if (update.sessionUpdate === "compaction_update" || update.sessionUpdate === "compaction_summary_chunk") {
      const index = messages.findIndex(msg => msg.sessionId === curr.sessionId && msg.update.sessionUpdate === "compaction_update" && msg.update.compactionId === update.compactionId);
      const previous = index < 0 ? undefined : messages[index].update as AcpSDK.CompactionUpdate & { sessionUpdate: "compaction_update" };
      const merged: AcpSDK.CompactionUpdate & { sessionUpdate: "compaction_update" } = update.sessionUpdate === "compaction_summary_chunk"
        ? { ...previous, sessionUpdate: "compaction_update", compactionId: update.compactionId, status: previous?.status || "in_progress", summary: [...(previous?.summary || []), update.content] }
        : { ...previous, ...update };
      const notification = { ...curr, update: merged };

      if (index < 0) return [...messages, notification];
      return messages.map((msg, i) => i === index ? notification : msg);
    }

    if ((update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "agent_thought_chunk") && update.messageId && update.content.type === "text") {
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg.sessionId !== curr.sessionId || (msg.update.sessionUpdate !== "agent_message_chunk" && msg.update.sessionUpdate !== "user_message_chunk" && msg.update.sessionUpdate !== "agent_thought_chunk") || msg.update.sessionUpdate !== update.sessionUpdate || msg.update.messageId !== update.messageId || msg.update.content.type !== "text") continue;
          update.content.text = `${msg.update.content.text}${update.content.text}`;
          messages[i] = curr;

          return [...messages];
      }
    }

    if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
      const index = messages.findIndex(({ sessionId, update: previous }) =>
        sessionId === curr.sessionId && (previous.sessionUpdate === "tool_call" || previous.sessionUpdate === "tool_call_update") && previous.toolCallId === update.toolCallId
      );
      const previous = messages[index]?.update;
      if (previous?.sessionUpdate === "tool_call" || previous?.sessionUpdate === "tool_call_update") {
        if (replaceTool) return messages.map((message, i) => i === index ? curr : message);
        const meta: Record<string, unknown> = { ...previous._meta };
        delete meta.permissionRequest;
        delete meta.elicitationRequest;

        const notification: AcpSDK.SessionNotification = {
          ...curr, update: { ...previous, ...update, sessionUpdate: "tool_call_update", _meta: { ...meta, ...update._meta } },
        };
        return messages.map((message, i) => i === index ? notification : message);
      }
    }
    return [...messages, curr];
  }

  function scrollTo(direction: "top" | "bottom" | "up" | "down" | "pageup" | "pagedown") {
    if (!scroll.current?.parentElement) return;
    switch (direction) {
      case "pagedown": return scroll.current.parentElement.scrollBy({ top: scroll.current.parentElement.clientHeight, behavior: "smooth" });
      case "pageup": return scroll.current.parentElement.scrollBy({ top: -scroll.current.parentElement.clientHeight, behavior: "smooth" });
      case "top": return scroll.current.parentElement.scrollTo({ top: 0, behavior: "smooth" });
      case "bottom": return scroll.current.scrollIntoView({ behavior: "smooth" });
      case "up": return scroll.current.parentElement.scrollBy({ top: -50, behavior: "smooth" });
      case "down": return scroll.current.parentElement.scrollBy({ top: 50, behavior: "smooth" });
    }
  }

  function onScrollContainer(e: React.UIEvent) {
    const el = e.currentTarget;
    setState(state => ({ ...state, scroll: el.scrollHeight - el.scrollTop - el.clientHeight > 5 }));
  }

  function openSettingForm(key: "customs" | "mcpServers", index?: number, kind: "stdio" | "http" = "stdio") {
    const pairs = (title: string) => schema.array(title, schema.object({ name: schema.string("Name"), value: schema.string("Value") }, ["name", "value"]));
    const server = kind === "http"
      ? schema.object({ type: { const: "http" }, name: schema.string("Name"), url: schema.string("URL"), headers: pairs("Headers") }, ["name", "url"])
      : schema.object({
        name: schema.string("Name"), command: schema.string("Command"), args: schema.array("Arguments", schema.string("Argument")), env: pairs("Environment"),
      }, ["name", "command"]);
    const [title, form, name] = key === "customs"
      ? [`${uiIcons.agent} Custom agent`, schema.object({
        name: schema.string("Name"),
        package: schema.object({
          command: schema.array("Command", schema.string("Argument"), { description: "Executable followed by its arguments", default: [""] }),
          env: schema.record("Environment", schema.string("Value")),
        }),
      }, ["name"]), "Save & Start"]
      : [`${uiIcons.mcp} MCP server (${kind})`, schema.object({ enabled: schema.boolean("Enabled", true), server }), "Save"];

    emit.share("form:open", {
      title, schema: form, values: index === undefined ? undefined : acp[key][index],
      actions: [
        { action: "save", name, color: "green", font: uiIcons.save, submit: true },
        ...(index === undefined ? [] : [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }]),
      ],
      reply: { event: "acp:setting:save", via: "share", args: [key, index] },
    } satisfies IFormRequest);
  }

  function onAcpSettingSave(key: "customs" | "mcpServers", index: number | undefined, action?: string, item?: SettingItem) {
    if (action !== "delete" && (action !== "save" || !item)) return;

    const updated = updateApp(app => {
      const items: SettingItem[] = app.setting.acp[key];
      const next = items.toSpliced(index ?? items.length, index === undefined ? 0 : 1, ...(action === "save" && item ? [item] : []));
      return { ...app, setting: { ...app.setting, acp: { ...app.setting.acp, [key]: next } } };
    });
    if (updated && action === "save" && key === "customs" && item && "package" in item) onAcpAgentStart(item);
  }

  function onAcpAuthenticate(method: AcpSDK.AuthMethod) {
    const { type, vars = [], link } = method as { type?: string; link?: string; vars?: { name: string; label?: string; secret?: boolean; optional?: boolean }[] };

    if (type !== "env_var") {
      emit.send("acp:auth:authenticate", method.id);
      return;
    }

    emit.share("form:open", {
      title: `󰌆 ${method.name}`, message: [method.description, link].filter(Boolean).join("\n"),
      schema: schema.object(
        Object.fromEntries(vars.map(({ name, label, secret }) => [name, schema.string(label || name, secret === false ? undefined : { format: "password" })])),
        vars.filter(({ optional }) => !optional).map(({ name }) => name),
      ),
      actions: [{ action: "authenticate", name: "Authenticate", color: "cyan", font: "󰌆", submit: true }],
      reply: { event: "acp:auth:authenticate", via: "send", args: [method.id] },
    } satisfies IFormRequest);
  }

  function onAcpAgentStart(agent: IAcpRegistryAgent) {
    emit.send("acp:agent:start", agent);
  }

  function onAcpAgentStop() {
    emit.send("acp:agent:stop");
  }

  function onAcpAuthLogout() {
    emit.send("acp:auth:logout");
  }

  function onAcpFollowToggle() {
    emit.send("acp:follow:toggle");
  }

  function onAcpSessionCreate() {
    emit.send("acp:session:create");
  }

  function onAcpSessionSwitch(sessionId: string) {
    if (checkAcpStatus("connected")) {
      emit.send("acp:session:switch", sessionId);
    }
  }

  function getSessionForm(session: IAcpSession): IFormRequest {
    const fields = {
      ...(sessionCapabilities?.title && { title: schema.string(session.name, { description: "Enter a new title to rename the session, or to name the fork when Fork is checked" }) }),
      ...(sessionCapabilities?.fork && { fork: schema.boolean("Fork") }),
      ...(sessionCapabilities?.archive && { archived: schema.boolean("Archived") }),
    };
    const editable = Object.keys(fields).length > 0;

    return {
      title: `${uiIcons.edit} Edit session`,
      schema: editable ? schema.object(fields) : undefined,
      values: { title: "", fork: false, archived: !!session.archived },
      actions: [
        ...(editable ? [{ action: "save", name: "Save", color: "green", font: uiIcons.save, submit: true }] : []),
        ...(sessionCapabilities?.close && session.loaded ? [{ action: "close", name: "Stop", color: "orange", font: uiIcons.stop }] : []),
        ...(sessionCapabilities?.delete ? [{ action: "delete", name: "Delete", color: "red", font: uiIcons.close }] : []),
      ],
      reply: { event: "acp:session:action", via: "send", args: [session.id] },
    };
  }

  function onAcpSessionEdit(e: React.MouseEvent, form: IFormRequest) {
    e.stopPropagation();
    emit.share("form:open", form);
  }

  function onAcpSessionConfig(configId: string, value: string | boolean) {
    checkAcpStatus("processing") || emit.send("acp:session:config", configId, value);
  }

  function onRemoveFile(file: string) {
    setState(state => ({ ...state, files: state.files.filter(f => f !== file) }));
  }

  function onRemoveAttachment(index: number) {
    setState(state => ({ ...state, attachments: state.attachments.filter((_, i) => i !== index) }));
  }

  function onPaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);

    if (!files.length) return;

    e.preventDefault();

    const readBase64 = (file: File) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]+,/, ""));
      reader.readAsDataURL(file);
    });

    Promise.all(files.map(async (file): Promise<State["attachments"][number]> => {
      if (file.type.startsWith("image/")) {
        return { type: "image", data: await readBase64(file), mimeType: file.type };
      }

      const uri = `file:///${encodeURIComponent(file.name)}`;

      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        return { type: "resource", resource: { uri, mimeType: file.type || "text/plain", text } };
      } catch {
        return { type: "resource", resource: { uri, mimeType: file.type || "application/octet-stream", blob: await readBase64(file) } };
      }
    })).then(attachments => setState(state => ({ ...state, attachments: [...state.attachments, ...attachments] })));
  }

  function onConfirmInput() {
    if (!hasPrompt || (checkAcpStatus("processing") && !queueable)) return;

    const prompt = [state.promptContext?.value, state.input.trim()].filter(Boolean).join(" ");

    emit.send("acp:prompt:send", state.status.sessionId, prompt, state.files, state.attachments, state.promptContext?.skill);
    setState(state => ({ ...state, input: "", files: [], attachments: [], promptContext: undefined }));
  }

  function onAcpPromptCancel() {
    if (!checkAcpStatus("processing")) {
      return;
    }

    emit.send("acp:prompt:cancel", state.status.sessionId);
  }

  function onNormalKeyDown(e: React.KeyboardEvent) {
    e.stopPropagation();
    e.preventDefault();

    switch (e.key) {
      case "i": return textarea.current?.focus();
      case "g": return scrollTo("top");
      case "G": return scrollTo("bottom");
      case "k": return scrollTo("up");
      case "j": return scrollTo("down");
      case "u": return e.ctrlKey && scrollTo("pageup");
      case "d": return e.ctrlKey && scrollTo("pagedown");
      case "q": return onAcpPromptCancel();
      case "n": return state.search.query && onSearch(state.search.active + 1);
      case "N": return state.search.query && onSearch(state.search.active - 1);
      case "/": return onSearchInput();
      case "Enter": return onConfirmInput();
      case "Escape": return state.search.highlight && clearSearch();
    }
  }

  function isSkill(command: AcpSDK.AvailableCommand) {
    return (command as { type?: string }).type === "skill";
  }

  function selectCommandSuggestion(command: AcpSDK.AvailableCommand) {
    const promptContext = isSkill(command)
      ? { label: `skill: ${command.name}`, value: "", skill: command.name }
      : { label: `/${command.name}`, value: `/${command.name}` };
    setState(state => ({ ...state, input: "", promptContext }));
    setSuggestion(0);
  }

  function onInputKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;

    if (showCommandSuggestions && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === "Escape") {
        setSuggestionsDismissed(true);
      } else if (e.key === "Enter") {
        selectCommandSuggestion(commandSuggestions[selectedSuggestion]);
      } else {
        const step = e.key === "ArrowDown" ? 1 : -1;
        const next = (selectedSuggestion + step + commandSuggestions.length) % commandSuggestions.length;
        setSuggestion(next);
        document.getElementById(`${suggestionsId}-${next}`)?.scrollIntoView({ block: "nearest" });
      }
      return;
    }

    if (e.key === "Escape") {
      e.preventDefault();
      command.current?.focus();
    }
  }

  function onSearchInput() {
    searchInput.current?.focus();
  }

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || !["Enter", "Escape"].includes(e.key)) return;

    e.preventDefault();
    e.key === "Enter" && setState(state => ({ ...state, search: { ...state.search, highlight: true, active: 0 } }));
    command.current?.focus();
  }

  function onSearch(active: number) {
    setState(s => ({ ...s, search: { ...s.search, highlight: true, active } }));
  }

  function clearSearch() {
    setState(s => ({ ...s, search: { ...s.search, highlight: false } }));
  }

  const sessionsById = React.useMemo(() => new Map(state.sessions.map(session => [session.id, session])), [state.sessions]);

  function checkAcpStatus(type: "connected" | "processing"): boolean {
    const status = type === "connected"
      ? ["connected", "processing"]
      : ["connecting", "processing", "authenticating"];

    return status.includes(state.status.status);
  }

  function renderRegistryAgent({ name, agent, custom }: { name: string; agent: IAcpRegistryAgent; custom?: boolean }, label: string) {
    return (
      <MenuItemComponent key={`${custom ? "custom" : "registry"}:${name}`} title={agent.description || undefined}
        onClick={() => custom ? openSettingForm("customs", acp.customs.findIndex(custom => custom === agent)) : onAcpAgentStart(agent)}
        leftSection={<AgentIcon icon={agent.icon} />}
      >
        {label}
      </MenuItemComponent>
    );
  }

  function stripButtonProps(name: NonNullable<typeof drawer>, title: string) {
    return {
      ...chipProps(drawer === name), title, "aria-expanded": drawer === name,
      onClick: () => setDrawer(drawer === name ? undefined : name),
    };
  }

  function renderSessionItem(session: IAcpSession) {
    const form = getSessionForm(session);
    const waiting = session.activity === "requires_action";
    const running = !waiting && (session.activity === "running" || !!session.background?.length);
    const idle = session.activity === "idle";

    return (
      <MenuItemComponent key={session.id} active={state.status.sessionId === session.id} onClick={() => onAcpSessionSwitch(session.id)}
        leftSection={<Box component="span" w="1em" display="inline-flex" style={{ justifyContent: "center" }}>
          {running ? (
            <Box component="span" role="img" aria-label="Running" title="Running">
              <Loader size="1em" aria-hidden="true" />
            </Box>
          ) : waiting ? (
            <Box component="span" role="img" aria-label="Waiting for input" title="Waiting for input" c="yellow">
              <i aria-hidden="true">{uiIcons.pending}</i>
            </Box>
          ) : idle ? (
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

  function renderConfigOption(config: AcpSDK.SessionConfigOption) {
    switch (config.type) {
      case "boolean":
        return (
          <Button key={config.id} {...chipProps(config.currentValue)} title={config.name} leftSection={config.currentValue ? <i>{uiIcons.accept}</i> : undefined}
            onClick={() => onAcpSessionConfig(config.id, !config.currentValue)}
          >
            {config.name}
          </Button>
        );
      case "select":
        const renderConfigSelectOption = (option: AcpSDK.SessionConfigSelectOption) => (
          <MenuItemComponent key={option.value} active={config.currentValue === option.value} title={option.description || ""} onClick={() => onAcpSessionConfig(config.id, option.value)}>
            {option.name}
          </MenuItemComponent>
        );
        return (
          <MenuComponent key={config.id} label={() => <Button {...chipProps(false)} title={config.name} rightSection={<span style={{ opacity: .6 }}>▾</span>}>{getConfigValueName(config) || config.name}</Button>}>
            {config.options.map(option => "group" in option
              ? <SubMenuComponent key={option.group} label={option.name}>{option.options.map(renderConfigSelectOption)}</SubMenuComponent>
              : renderConfigSelectOption(option))
            }
          </MenuComponent>
        );
      default:
        return null;
    }
  }

  function chipProps(active: boolean) {
    return {
      variant: active ? "light" : "default",
      size: "compact-xs",
      fw: 400,
      style: { fontSize: "inherit", height: "var(--envim-control-size)", flexShrink: 0 },
    } as const;
  }

  function getConfigValueName(config: AcpSDK.SessionConfigOption) {
    if (config.type !== "select") return "";

    const options = config.options.flatMap(option => "group" in option ? option.options : [option]);

    return options.find(option => option.value === config.currentValue)?.name || "";
  }

  const connected = checkAcpStatus("connected");
  const protocol = acp.protocol ?? "v1";
  const waitingSessions = state.sessions.filter(session => !session.subagent && !session.archived && session.id !== state.status.sessionId
    && session.activity === "requires_action").length;
  const stripRunning = state.status.status === "processing" && state.session?.activity !== "requires_action";
  const backgroundCount = state.session?.background?.length ?? 0;
  const plan = state.session ? planProgress(state.session) : { entries: [], completed: 0 };

  return (
    <FocusProvider targets={[command, textarea, searchInput]}>
      <Stack className="acp-panel" gap={8} p={8} bg="var(--mantine-color-body)" style={visible ? styles.panel : styles.invisible}>
        <input style={styles.command} type="text" ref={command} onKeyDown={onNormalKeyDown} tabIndex={-1} />

        <Group gap={4} wrap="nowrap">
          {connected && state.status.agent
            ? <Group gap={4} wrap="nowrap" px={4} miw={0} maw="35%"><AgentIcon icon={state.status.agent.icon} /><Text component="span" inherit truncate>{state.status.agent.name}</Text></Group>
            : connected || checkAcpStatus("processing")
              ? <Text size="xs" c="dimmed" px={4}>No agent</Text>
              : (
                <MenuComponent label={() => <Button variant="subtle" color="gray" size="compact-xs" fw={500} title="Start agent" rightSection={<span aria-hidden="true">▾</span>}>No agent</Button>}>
                  {query => <>
                    <TreeMenuItems query={query} text={({ agent }) => agent.description || ""} render={renderRegistryAgent}
                      items={[...(registry ?? []).map(agent => ({ name: agent.name, agent })), ...acp.customs.map(agent => ({ name: agent.name, agent, custom: true }))]} />
                    <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} onClick={() => openSettingForm("customs")}>Add</MenuItemComponent>
                  </>}
                </MenuComponent>
              )}
          {connected ? (
            <Menu trigger="click-hover" openDelay={150} closeDelay={250} position="bottom-start" shadow="md" trapFocus={false}>
              <Menu.Target>
                <Button variant="subtle" color="gray" size="compact-xs" fw={500} title={state.session?.name || "Select session"}
                  rightSection={<Group gap={4} wrap="nowrap">
                    {waitingSessions > 0 && <Badge size="xs" color="yellow" variant="light" circle title={`${waitingSessions} other session${waitingSessions === 1 ? "" : "s"} waiting for input`}>{waitingSessions}</Badge>}
                    <span aria-hidden="true">▾</span>
                  </Group>} style={{ flex: "1 1 0", minWidth: 0 }}
                  styles={{ inner: { minWidth: 0 }, label: { minWidth: 0 } }}
                >
                  <Text component="span" inherit truncate>{state.session?.name || "No active session"}</Text>
                </Button>
              </Menu.Target>
              <Menu.Dropdown ref={trackMenu} style={{ maxHeight: "50vh", maxWidth: "50vw", overflowY: "auto" }}>
                {state.sessions.filter(session => !session.subagent && !session.archived).map(renderSessionItem)}
                {sessionCapabilities?.archive && (
                  <SubMenuComponent label="Archived" leftSection={<i>󰀼</i>}>
                    {state.sessions.filter(session => !session.subagent && session.archived).map(renderSessionItem)}
                  </SubMenuComponent>
                )}
                <MenuItemComponent leftSection={<i>{uiIcons.add}</i>} title="New session" onClick={onAcpSessionCreate}>Add</MenuItemComponent>
              </Menu.Dropdown>
            </Menu>
          ) : <div className="space" />}
          {connected && <ActionIcon color={state.status.follow !== undefined ? "yellow" : "gray"} title="Follow" onClick={onAcpFollowToggle}><i>{state.status.follow !== undefined ? "󰈈" : "󰈉"}</i></ActionIcon>}
          <MenuComponent label={() => <ActionIcon title="Settings" aria-label="Settings"><i>{uiIcons.settings}</i></ActionIcon>}>
            {state.session && <>
              <MenuItemComponent leftSection={<i>{uiIcons.search}</i>} rightSection={<Text size="xs" c="dimmed">/</Text>} onClick={onSearchInput}>Search messages</MenuItemComponent>
              <Menu.Divider />
            </>}
            <SubMenuComponent label="ACP protocol">
              {(["v1", "v2-preview"] as const).map(version => (
                <MenuItemComponent key={version} leftSection={protocol === version ? "✓" : undefined}
                  onClick={() => updateApp(app => ({ ...app, setting: {
                    ...app.setting, acp: { ...app.setting.acp, protocol: version },
                  } }))}
                >{version === "v1" ? "v1" : "Prefer v2 Preview"}</MenuItemComponent>
              ))}
            </SubMenuComponent>
            <SubMenuComponent label="MCP servers" leftSection={<i>{uiIcons.mcp}</i>}>
              {acp.mcpServers.map((mcp, i) => (
                <MenuItemComponent key={i} onClick={() => openSettingForm("mcpServers", i, "url" in mcp.server ? "http" : "stdio")}
                  style={mcp.enabled ? undefined : { opacity: .5 }}
                >
                  {mcp.server.name}
                </MenuItemComponent>
              ))}
              <SubMenuComponent label="Add" leftSection={<i>{uiIcons.add}</i>}>
                <MenuItemComponent onClick={() => openSettingForm("mcpServers", undefined, "stdio")}>stdio</MenuItemComponent>
                <MenuItemComponent onClick={() => openSettingForm("mcpServers", undefined, "http")}>HTTP</MenuItemComponent>
              </SubMenuComponent>
            </SubMenuComponent>
            {connected && state.status.authStatus?.accounts?.filter(account => account.active !== false).map((account, i) => (
              <Menu.Label key={i}>{[account.label, account.name || account.email, account.organization].filter(Boolean).join(" · ")}</Menu.Label>
            ))}
            {connected && state.status.initialize?.agentCapabilities?.auth?.logout && <MenuItemComponent leftSection={<i>󰍃</i>} onClick={onAcpAuthLogout}>Logout</MenuItemComponent>}
            {(connected || state.status.status === "authenticating") && <>
              <Menu.Divider />
              <MenuItemComponent color="red" leftSection={<i>{uiIcons.quit}</i>} onClick={onAcpAgentStop}>Stop agent</MenuItemComponent>
            </>}
          </MenuComponent>
        </Group>

        <Paper withBorder radius="md" className="acp-messages" data-mode={color} style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", position: "relative" }}>
          {state.status.status === "authenticating" ? (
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
              <Stack gap={0} p={6} style={{ flex: "1 1 auto", overflow: "auto" }} onScroll={onScrollContainer}>
                <MessageComponent messages={state.messages} sessionId={state.status.sessionId} sessions={sessionsById} />
                {state.session?.queued?.map(entry => (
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
          ) : state.status.status === "connecting" ? (
            <Stack align="center" justify="center" gap={4} p="md" style={{ flex: 1 }}>
              <Loader size="sm" />
              <Text size="xs" c="dimmed">Connecting to {state.status.agent?.name}</Text>
            </Stack>
          ) : (
            <Text size="xs" c="dimmed" m="auto">No active session</Text>
          )}
        </Paper>

        {state.notice && (
          <Alert variant="light" color={({ error: "red", warning: "yellow" } as Record<string, string>)[state.notice.severity] ?? "blue"} p="xs" className="selectable"
            icon={<i>{({ error: uiIcons.error, warning: uiIcons.warning } as Record<string, string>)[state.notice.severity] ?? uiIcons.info}</i>}
            title={state.notice.title} role={state.notice.severity === "error" ? "alert" : "status"}
          >
            {state.notice.description}
          </Alert>
        )}
        {state.status.elicitation && (
          <ElicitationComponent key={state.status.elicitation.requestId} request={state.status.elicitation} />
        )}
        {(stripRunning || backgroundCount > 0 || plan.entries.length > 0 || mcpApps.apps.length > 0 || state.session?.usage) && (
          <Group gap={4} wrap="nowrap" px={2} className="acp-status-strip">
            {stripRunning && <Loader size="1em" aria-label="Running" />}
            {backgroundCount > 0 && <Button {...stripButtonProps("background", "Background work")} leftSection={<i>{uiIcons.background}</i>}>{backgroundCount}</Button>}
            {plan.entries.length > 0 && <Button {...stripButtonProps("plans", "Plans")} leftSection={<i>{uiIcons.plan}</i>}>{plan.completed}/{plan.entries.length}</Button>}
            {mcpApps.apps.length > 0 && <Button {...stripButtonProps("apps", "MCP apps")} leftSection={<i>{uiIcons.app}</i>}>{mcpApps.apps.length}</Button>}
            <Box flex={1} />
            {state.session?.usage && <UsageComponent {...state.session.usage} />}
          </Group>
        )}
        {drawer === "background" && backgroundCount > 0 && (
          <Paper withBorder radius="md" p={6}>
            <Text size="xs" fw={500}>Background work</Text>
            {state.session!.background!.map(item => (
              <Group key={JSON.stringify([item.type, item.id])} gap={4} justify="space-between" wrap="nowrap">
                <Text size="xs" truncate>{item.label}</Text>
                {item.cancel && <Button size="compact-xs" variant="subtle" aria-label={`Stop ${item.label}`} onClick={() =>
                  emit.send("acp:background:cancel", state.session?.id, item.type, item.id)}>Stop</Button>}
              </Group>
            ))}
          </Paper>
        )}
        {drawer === "plans" && plan.entries.length > 0 && (
          <Paper withBorder radius="md" p={6} mah="30vh" style={{ overflowY: "auto" }}>
            <SessionPlanEntries session={state.session!} />
          </Paper>
        )}
        {state.status.sessionId && (
          <Paper withBorder radius="md" p={6} display={drawer === "apps" && mcpApps.apps.length > 0 ? undefined : "none"}>
            <Stack gap={2}><McpAppsComponent sessionId={state.status.sessionId} {...mcpApps} /></Stack>
          </Paper>
        )}

        {checkAcpStatus("connected") && (
          <Paper withBorder radius="md" p={6} className="acp-composer">
            {(state.promptContext || state.files.length > 0 || state.attachments.length > 0) && (
              <Group gap={4} mb={4}>
                {state.promptContext && (
                  <Badge variant="light" color="violet" tt="none" rightSection={<CloseButton onClick={() => onSetPromptContext()} />}>{state.promptContext.label}</Badge>
                )}
                {state.files.map(file => (
                  <Badge key={file} variant="light" color="gray" tt="none" title={file} leftSection={<i></i>}
                    rightSection={<CloseButton onClick={() => onRemoveFile(file)} />}
                  >{file.replace(/.*\//, "")}</Badge>
                ))}
                {state.attachments.map((attachment, index) => attachment.type === "image" ? (
                  <Badge key={index} variant="light" color="gray" tt="none" h="auto" p={2}
                    rightSection={<CloseButton onClick={() => onRemoveAttachment(index)} />}
                  ><img src={`data:${attachment.mimeType};base64,${attachment.data}`} style={{ height: 32, display: "block" }} /></Badge>
                ) : (
                  <Badge key={index} variant="light" color="gray" tt="none" leftSection={<i></i>}
                    rightSection={<CloseButton onClick={() => onRemoveAttachment(index)} />}
                  >{decodeURIComponent(attachment.resource.uri.replace(/.*\//, ""))}</Badge>
                ))}
              </Group>
            )}
            <Popover opened={showCommandSuggestions} position="top-start" width="target" closeOnClickOutside={false} closeOnEscape={false}>
              <Popover.Target>
                <Box>
                  <Textarea
                    ref={textarea}
                    variant="unstyled"
                    size="xs"
                    styles={{ input: { fontSize: "inherit" } }}
                    placeholder="Type your message"
                    value={state.input}
                    onChange={e => {
                      const input = e.currentTarget.value;
                      setState(state => ({ ...state, input }));
                      setSuggestion(0);
                      setSuggestionsDismissed(false);
                    }}
                    onFocus={() => setSuggestionsDismissed(false)}
                    aria-autocomplete="list"
                    aria-controls={showCommandSuggestions ? suggestionsId : undefined}
                    aria-activedescendant={showCommandSuggestions ? `${suggestionsId}-${selectedSuggestion}` : undefined}
                    onKeyDown={onInputKeyDown}
                    onPaste={onPaste}
                    autosize
                    minRows={3}
                    maxRows={12}
                  />
                </Box>
              </Popover.Target>
              <Popover.Dropdown p={4}>
                <Stack id={suggestionsId} role="listbox" aria-label="Slash commands" gap={2} mah={200} style={{ overflowY: "auto" }}>
                  {commandSuggestions.map((command, index) => (
                    <UnstyledButton key={command.name} id={`${suggestionsId}-${index}`} role="option" aria-selected={index === selectedSuggestion}
                      tabIndex={-1} px={8} py={4}
                      style={{
                        flexShrink: 0, borderRadius: "var(--mantine-radius-sm)", overflowWrap: "anywhere",
                        background: index === selectedSuggestion ? "var(--mantine-primary-color-light)" : undefined,
                      }}
                      onMouseDown={event => event.preventDefault()} onClick={() => selectCommandSuggestion(command)}
                    >
                      <Text size="xs" fw={500}>{isSkill(command) ? command.name : `/${command.name}`}{isSkill(command) && <Text span size="xs" c="dimmed"> skill</Text>}</Text>
                      {command.description && <Text size="xs" c="dimmed">{command.description}</Text>}
                    </UnstyledButton>
                  ))}
                </Stack>
              </Popover.Dropdown>
            </Popover>
            <Group gap={4} wrap="nowrap" align="flex-end">
              <Group gap={4} style={{ flex: 1, minWidth: 0 }}>
                {(state.session ? state.session.configOptions : state.status.sessionOptions)?.map(renderConfigOption)}
              </Group>
              <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
                {checkAcpStatus("processing") && !(queueable && hasPrompt) ? (
                  <ActionIcon variant="light" color="red" title="Cancel" onClick={onAcpPromptCancel}>
                    <i>{uiIcons.stop}</i>
                  </ActionIcon>
                ) : (
                  <ActionIcon variant="filled" title="Send" onClick={onConfirmInput}><i>󰒊</i></ActionIcon>
                )}
              </Group>
            </Group>
          </Paper>
        )}

      </Stack>
    </FocusProvider>
  );
}

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function UsageComponent({ used, size, cost }: AcpSDK.UsageUpdate) {
  const ratio = size > 0 ? used / size : 0;
  const color = ratio < 0.6 ? "green" : ratio < 0.85 ? "yellow" : "red";

  return (
    <Group gap={4} wrap="nowrap" c="dimmed" fz={10} style={{ flexShrink: 0 }}>
      <RingProgress size={16} thickness={3} sections={[{ value: ratio * 100, color }]} />
      <span style={{ whiteSpace: "nowrap" }}>{compact.format(used)} / {compact.format(size)}</span>
      {cost && <span style={{ whiteSpace: "nowrap" }}>{cost.amount.toLocaleString()} {cost.currency}</span>}
    </Group>
  );
}
