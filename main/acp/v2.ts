import { randomBytes } from "crypto";
import * as V2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";
import type { IAcpSession, IAcpTerminalOutput } from "common/interface";
import { Mcp } from "main/mcp";
import { browserScopes } from "main/browser/mcp/scopes";
import { sessionDirectories, addListedSession, clientInfo, listParams, stripAnsi, toolKey, type AcpAdapter, type AcpHost, type InitialConfig } from "./adapter";

export class AcpV2 implements AcpAdapter {
  readonly keepsSessionsAttached = true;
  private connection: V2.ClientConnection | null = null;
  private mcpCapabilities?: V2.McpCapabilities | null;
  private selectedV1 = false;
  private authStatusSupported = false;
  private readonly replays = new Map<string, { updates: V2.UpdateSessionNotification[]; sessions: Set<string>; complete: boolean }>();
  private readonly background = new Map<string, V2.BackgroundWork[]>();
  private readonly tools = new Map<string, V2.ToolCallUpdate>();
  private readonly terminals = new Map<string, V2.TerminalUpdate & { bytes?: Buffer }>();

  constructor(private readonly host: AcpHost) {}

  async initialize(stream: V2.Stream) {
    const connection = this.buildApp().connect(stream);
    this.connection = connection;
    try {
      const response = await connection.agent.request(V2.methods.agent.initialize, {
        protocolVersion: 2, info: clientInfo,
        capabilities: { auth: { terminal: {} }, elicitation: { form: {}, url: {} }, session: { commands: { skill: {} } } },
      });
      if (this.selectedV1) return "fallback" as const;
      if (response.protocolVersion !== 2) throw new Error(`Unsupported ACP protocol version: ${response.protocolVersion}`);
      this.mcpCapabilities = response.capabilities?.session?.mcp;
      this.authStatusSupported = !!response.capabilities?.auth?.status;
      return this.normalizeInitialize(response);
    } catch (err) {
      if (this.selectedV1 || (err instanceof V2.RequestError && err.code === -32022
        && (err.data as V2.UnsupportedProtocolVersionErrorData | undefined)?.supported?.includes(1))) return "fallback" as const;
      throw err;
    }
  }

  observeFrame(data: string) {
    if (this.host.getState().status !== "connecting") return;
    try {
      if (JSON.parse(data).result?.protocolVersion === 1) this.selectedV1 = true;
    } catch {
      return;
    }
  }

  dispose() {
    const connection = this.connection;
    this.connection = null;
    connection?.close();
    this.replays.clear();
    this.background.clear();
    this.tools.clear();
    this.terminals.clear();
  }

  hasToolSnapshot(sessionId: string, toolCallId: string) {
    return this.tools.has(toolKey(sessionId, toolCallId));
  }

  forgetSession(sessionId: string) {
    this.background.delete(sessionId);
    for (const id of this.tools.keys()) {
      if (JSON.parse(id)[0] === sessionId) this.tools.delete(id);
    }
    for (const id of this.terminals.keys()) {
      if (JSON.parse(id)[0] === sessionId) this.terminals.delete(id);
    }
  }

  authenticate(methodId: string) {
    return this.connection!.agent.request(V2.methods.agent.auth.login, { methodId });
  }

  logout() {
    return this.connection!.agent.request(V2.methods.agent.auth.logout, {});
  }

  async authStatus() {
    if (!this.authStatusSupported) return;
    return this.connection!.agent.request(V2.methods.agent.auth.status, {}).catch(() => undefined);
  }

  async quotaStatus() {
    if (!this.host.getState().initialize?.agentCapabilities?.quota) return;
    return await this.connection!.agent.request(V2.methods.agent.quota.status, {}) as AcpSDK.QuotaStatusResponse;
  }

  private configValue({ configId, value }: InitialConfig) {
    return typeof value === "boolean" ? { configId, type: "boolean" as const, value } : { configId, type: "id" as const, value };
  }

  async createSession(configOptions: InitialConfig[]) {
    const connection = this.connection!;
    const browser = browserScopes.scope(this.host.workspace.id);
    const response = await connection.agent.request(V2.methods.agent.session.new, {
      cwd: this.host.workspace.cwd, mcpServers: await this.mcpServers(browser.id),
      ...await sessionDirectories(this.host, browser),
      ...(configOptions.length ? { configOptions: configOptions.map(this.configValue) } : {}),
    });
    browser.bind(response.sessionId);
    return { sessionId: response.sessionId, activity: "idle" as const, commands: (response.availableCommands ?? []) as AcpSDK.AvailableCommand[],
      configOptions: this.normalizeConfig(response.configOptions) };
  }

  async forkSession(sessionId: string) {
    const connection = this.connection!;
    const browser = browserScopes.scope(this.host.workspace.id);
    const response = await connection.agent.request(V2.methods.agent.session.fork, {
      sessionId, cwd: this.host.getSessions()[sessionId]?.cwd ?? this.host.workspace.cwd, mcpServers: await this.mcpServers(browser.id),
      ...await sessionDirectories(this.host, browser),
    });
    browser.bind(response.sessionId);
    return { sessionId: response.sessionId };
  }

  deleteSession(sessionId: string) {
    return this.connection!.agent.request(V2.methods.agent.session.delete, { sessionId });
  }

  async setConfig(sessionId: string, configId: string, value: string | boolean) {
    const response = await this.connection!.agent.request(V2.methods.agent.session.setConfigOption, { sessionId, ...this.configValue({ configId, value }) });
    return { configOptions: this.normalizeConfig(response.configOptions) };
  }

  async sessionOptions() {
    const response = await this.connection!.agent.request(V2.methods.agent.session.options, { cwd: this.host.workspace.cwd });
    return this.normalizeConfig(response.configOptions);
  }

  setTitle(sessionId: string, title: string) {
    return this.connection!.agent.request(V2.methods.agent.session.setTitle, { sessionId, title });
  }

  closeSession(sessionId: string) {
    return this.connection!.agent.request(V2.methods.agent.session.close, { sessionId })
      .catch(err => { if (!(err instanceof V2.RequestError && err.code === -32002)) throw err; return {}; });
  }

  archiveSession(sessionId: string, archived: boolean) {
    return this.connection!.agent.request(archived ? V2.methods.agent.session.archive : V2.methods.agent.session.unarchive, { sessionId });
  }

  cancelPrompt(sessionId: string) {
    const connection = this.connection;
    if (!connection) return;
    void connection.agent.notify(V2.methods.agent.session.cancel, { sessionId })
      .catch(err => { if (connection === this.connection) this.host.reportError(err); });
  }

  prompt(sessionId: string, prompt: AcpSDK.ContentBlock[]) {
    const connection = this.connection;
    if (!connection) return;
    if (this.host.getState().sessionId === sessionId) this.host.setState({ ...this.host.getState(), status: "processing" });
    const session = this.host.getSessions()[sessionId];
    const activity = session.activity;
    const idempotencyKey = randomBytes(16).toString("hex");
    const text = prompt.flatMap(block => block.type === "text" ? [block.text] : block.type === "resource_link" ? [block.name] : []).join(" ");
    session.queued = [...session.queued ?? [], { id: idempotencyKey, text }];
    this.host.notifySessionUpdate();
    void connection.agent.request(V2.methods.agent.session.prompt, { sessionId, prompt, idempotencyKey }).catch(err => {
      if (connection !== this.connection) return;
      if (this.host.getState().sessionId === sessionId && this.host.getSessions()[sessionId]?.activity === activity) this.selectSession(sessionId);
      if (!(err instanceof V2.RequestError && err.code === -32800)) this.host.reportError(err);
    }).finally(() => {
      if (connection !== this.connection) return;
      session.queued = session.queued?.filter(entry => entry.id !== idempotencyKey);
      this.host.notifySessionUpdate();
    });
  }

  private activity(state: V2.StateUpdate["state"]): IAcpSession["activity"] {
    return state === "running" || state === "requires_action" || state === "idle" ? state : "unknown";
  }

  private normalizeInitialize(response: V2.InitializeResponse): AcpSDK.InitializeResponse {
    const session = response.capabilities?.session;
    return {
      protocolVersion: 2,
      agentInfo: response.info as AcpSDK.Implementation,
      authMethods: (response.authMethods ?? []).map(method => {
        if (method.type === "terminal") {
          const terminal = method as V2.AuthMethodTerminal;
          const env = terminal.env && Object.fromEntries(terminal.env.map(({ name, value }) => [name, value]));
          return { ...terminal, id: terminal.methodId, env };
        }
        return { ...method, id: method.methodId };
      }) as AcpSDK.AuthMethod[],
      agentCapabilities: {
        auth: { logout: response.authMethods?.length ? {} : undefined },
        quota: response.capabilities?.quota ? {} : undefined,
        promptCapabilities: {
          image: !!session?.prompt?.image,
          embeddedContext: !!session?.prompt?.embeddedContext,
          audio: !!session?.prompt?.audio,
        },
        mcpCapabilities: { http: !!session?.mcp?.http },
        sessionCapabilities: {
          additionalDirectories: session?.additionalDirectories,
          list: session ? {} : undefined,
          resume: session ? {} : undefined,
          close: session ? {} : undefined,
          delete: session?.delete ? {} : undefined,
          fork: session?.fork ? {} : undefined,
          archive: session?.archive ? {} : undefined,
          options: session?.options ? {} : undefined,
          title: session?.title ? {} : undefined,
          status: session?.status ? {} : undefined,
        },
      },
    };
  }

  private normalizeConfig(options: V2.SessionConfigOption[] = []): AcpSDK.SessionConfigOption[] {
    return options.map(option => ({
      ...option,
      id: option.configId,
      ...("options" in option && Array.isArray(option.options) && {
        options: option.options.map(entry => "groupId" in entry ? { ...entry, group: entry.groupId } : entry),
      }),
    })) as AcpSDK.SessionConfigOption[];
  }

  async listSessions() {
    const connection = this.connection;
    if (!connection) return;
    if (!this.host.getState().initialize?.agentCapabilities?.sessionCapabilities?.list) return;
    const seen = new Set<string>();
    const listed: string[] = [];
    let cursor: string | undefined;
    try {
      do {
        const response = await connection.agent.request(V2.methods.agent.session.list, { ...listParams(this.host), cursor });
        if (connection !== this.connection) return;
        for (const session of response.sessions) {
          if (!this.host.getSessions()[session.sessionId]) listed.push(session.sessionId);
          addListedSession(this.host, session);
        }
        this.host.notifySessionUpdate();
        cursor = response.nextCursor ?? undefined;
        if (cursor && seen.has(cursor)) throw new Error("ACP agent repeated a session list cursor");
        if (cursor) seen.add(cursor);
      } while (cursor);
      await this.loadStatus(connection, listed);
    } catch (err) {
      if (connection === this.connection) this.host.reportError(err);
    }
  }

  private async loadStatus(connection: V2.ClientConnection, sessionIds: string[]) {
    if (!this.host.getState().initialize?.agentCapabilities?.sessionCapabilities?.status) return;
    await Promise.all(sessionIds.map(async sessionId => {
      const response = await connection.agent.request(V2.methods.agent.session.status, { sessionId }).catch(() => undefined);
      const session = this.host.getSessions()[sessionId];
      if (connection !== this.connection || !session || session.loaded || response?.status !== "open" || !response.state) return;
      session.activity = this.activity(response.state.state);
    }));
    if (connection === this.connection) this.host.notifySessionUpdate();
  }

  private selectSession(sessionId: string) {
    const activity = this.host.getSessions()[sessionId]?.activity;
    this.host.setState({ ...this.host.getState(), sessionId, status: activity === "running" || activity === "requires_action" ? "processing" : "connected" });
    this.host.notifySessionUpdate();
  }

  async switchSession(session: IAcpSession) {
    const connection = this.connection;
    if (!connection || this.replays.size) return;
    if (session.loaded) {
      this.selectSession(session.id);
      return;
    }

    const replay = { updates: [] as V2.UpdateSessionNotification[], sessions: new Set([session.id]), complete: false };
    this.replays.set(session.id, replay);
    try {
      const browser = browserScopes.scope(this.host.workspace.id, session.id);
      const mcpServers = await this.mcpServers(browser.id);
      const directories = await sessionDirectories(this.host, browser);
      if (connection !== this.connection) return;
      const response = await connection.agent.request(V2.methods.agent.session.resume, {
        sessionId: session.id, cwd: session.cwd ?? this.host.workspace.cwd,
        mcpServers, ...directories, replayFrom: { type: "start" },
      });
      if (connection !== this.connection) return;
      if (!replay.complete) throw new Error("ACP agent did not finish replaying session history");
      this.host.workspace.emit.send("acp:messages:reset", [...replay.sessions]);
      session.loaded = true;
      this.replays.delete(session.id);
      const replaying = new Set(replay.sessions);
      for (const update of replay.updates) {
        if (update.update.sessionUpdate === "replay_complete") replaying.delete(update.sessionId);
        if (update.update.sessionUpdate === "state_update" && replaying.has(update.sessionId)) continue;
        this.applyUpdate(update, replaying.has(update.sessionId));
      }
      session.commands = (response.availableCommands ?? []) as AcpSDK.AvailableCommand[];
      session.configOptions = this.normalizeConfig(response.configOptions);
      this.selectSession(session.id);
    } catch (err) {
      if (connection === this.connection) this.host.reportError(err);
    } finally {
      if (this.replays.get(session.id) === replay) this.replays.delete(session.id);
    }
  }

  private async mcpServers(browserScope: string): Promise<V2.McpServer[]> {
    const capabilities = this.mcpCapabilities;
    if (!capabilities) return [];
    const servers = await Mcp.servers(this.host.workspace, this.host.getState().initialize, browserScope);
    return servers.flatMap((server): V2.McpServer[] => {
      if (!("type" in server)) return capabilities.stdio ? [{ ...server, type: "stdio" }] : [];
      if (server.type === "http") return capabilities.http ? [server] : [];
      return [];
    });
  }

  private onUpdate(params: V2.UpdateSessionNotification) {
    if (!this.connection) return;
    for (const [rootId, replay] of this.replays) {
      if (!replay.sessions.has(params.sessionId)) continue;
      if (params.update.sessionUpdate === "subagent_update" && "sessionId" in params.update && typeof params.update.sessionId === "string") {
        replay.sessions.add(params.update.sessionId);
      }
      if (params.update.sessionUpdate === "replay_complete" && params.sessionId === rootId) replay.complete = true;
      replay.updates.push(params);
      return;
    }
    this.applyUpdate(params);
  }

  private applyUpdate({ sessionId, update }: V2.UpdateSessionNotification, replaying = false) {
    const session = this.host.getSessions()[sessionId];
    if (!session?.loaded) return;

    switch (update.sessionUpdate) {
      case "replay_complete":
        return;
      case "state_update": {
        const { state, background, stopReason, error } = update as V2.StateUpdate & V2.ErrorStopReason & { stopReason?: string };
        const previous = session.activity;
        session.activity = this.activity(state);
        if (session.subagent) session.subagent.state = update as unknown as NonNullable<IAcpSession["subagent"]>["state"];
        this.background.set(sessionId, Array.isArray(background) ? background : []);
        this.refreshBackground(sessionId);
        if (!replaying && !session.subagent && previous && previous !== "idle" && state === "idle") this.host.onTurnEnd(sessionId, stopReason ?? "");
        if (this.host.getState().sessionId === sessionId) {
          this.selectSession(sessionId);
          if (state === "idle" && stopReason === "error" && error) {
            this.host.reportError(new V2.RequestError(error.code, error.message, error.data));
          }
        } else {
          this.host.notifySessionUpdate();
        }
        return;
      }
      case "user_message":
      case "agent_message":
      case "agent_thought": {
        const message = update as V2.UserMessage;
        if (message.content === undefined) return;
        const kind = `${update.sessionUpdate}_chunk` as "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk";
        this.host.workspace.emit.send("acp:message:replace", sessionId, kind, message.messageId, message.content ?? []);
        return;
      }
      case "terminal_update":
      case "terminal_output_chunk":
        this.updateTerminal(sessionId, update as (V2.TerminalUpdate & { sessionUpdate: "terminal_update" }) | (V2.TerminalOutputChunk & { sessionUpdate: "terminal_output_chunk" }));
        return;
      case "tool_call_update": {
        const patch = update as V2.ToolCallUpdate;
        const key = toolKey(sessionId, patch.toolCallId);
        const previous = this.tools.get(key);
        const merged = { ...previous, ...patch, _meta: this.patchMetadata(previous?._meta, patch._meta) };
        this.tools.set(key, merged);
        this.showTool(sessionId, merged);
        this.refreshBackground(sessionId);
        this.host.notifySessionUpdate();
        return;
      }
      case "config_option_update": {
        const config = update as V2.ConfigOptionUpdate;
        session.configOptions = this.normalizeConfig(config.configOptions);
        this.host.notifySessionUpdate();
        return;
      }
      case "subagent_update": {
        const child = update as V2.SubagentUpdate;
        this.host.onSessionUpdate({ sessionId, update: { ...child, ...(replaying ? { state: undefined, capabilities: undefined } : {}), sessionUpdate: "subagent_update" } as unknown as AcpSDK.SessionUpdate });
        this.refreshBackground(sessionId);
        this.host.notifySessionUpdate();
        return;
      }
      case "user_message_chunk":
      case "agent_message_chunk":
      case "agent_thought_chunk":
      case "session_message":
      case "session_message_chunk":
      case "plan_update":
      case "plan_removed":
      case "available_commands_update":
      case "session_info_update":
      case "usage_update":
      case "notice":
      case "compaction_update":
      case "compaction_summary_chunk":
        this.host.onSessionUpdate({ sessionId, update: update as unknown as AcpSDK.SessionUpdate });
    }
  }

  private patchMetadata(previous: V2.ToolCallUpdate["_meta"], patch: V2.ToolCallUpdate["_meta"]) {
    if (patch === undefined) return previous;
    if (patch === null) return null;
    const metadata = { ...previous };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete metadata[key];
      else metadata[key] = value;
    }
    return metadata;
  }

  private showTool(sessionId: string, tool: V2.ToolCallUpdate) {
    const update = tool as unknown as AcpSDK.ToolCallUpdate;
    const outputs: Record<string, IAcpTerminalOutput> = {};
    for (const content of update.content ?? []) {
      if (content.type !== "terminal") continue;
      const terminal = this.terminals.get(toolKey(sessionId, content.terminalId));
      if (terminal) outputs[content.terminalId] = this.terminalDisplay(terminal);
    }
    const activeRequest = this.host.getTools()[toolKey(sessionId, tool.toolCallId)]?.update._meta;
    this.host.processToolUpdate(sessionId, { ...update, _meta: {
      ...update._meta, terminals: outputs,
      ...(activeRequest?.permissionRequest ? { permissionRequest: activeRequest.permissionRequest } : {}),
      ...(activeRequest?.elicitationRequest ? { elicitationRequest: activeRequest.elicitationRequest } : {}),
    } });
  }

  private terminalDisplay(terminal: V2.TerminalUpdate & { bytes?: Buffer }): IAcpTerminalOutput {
    return {
      output: stripAnsi(terminal.bytes?.toString() ?? ""),
      truncated: false,
      exitStatus: terminal.exitStatus as IAcpTerminalOutput["exitStatus"],
    };
  }

  private updateTerminal(sessionId: string, update: (V2.TerminalUpdate & { sessionUpdate: "terminal_update" }) |
    (V2.TerminalOutputChunk & { sessionUpdate: "terminal_output_chunk" })) {
    const key = toolKey(sessionId, update.terminalId);
    const previous = this.terminals.get(key);
    const terminal = update.sessionUpdate === "terminal_output_chunk"
      ? { ...previous, terminalId: update.terminalId, bytes: Buffer.concat([previous?.bytes ?? Buffer.alloc(0), Buffer.from(update.data, "base64")]) }
      : { ...previous, ...update, bytes: update.output === undefined ? previous?.bytes : Buffer.from(update.output?.data ?? "", "base64") };
    this.terminals.set(key, terminal);
    this.host.processToolUpdate(sessionId, {
      toolCallId: `envim:terminal:${terminal.terminalId}`,
      title: terminal.command ?? "Terminal",
      status: terminal.exitStatus ? (terminal.exitStatus.exitCode === 0 ? "completed" : "failed") : "in_progress",
      content: [{ type: "terminal", terminalId: terminal.terminalId }],
      _meta: { terminals: { [terminal.terminalId]: this.terminalDisplay(terminal) } },
    });
    for (const [id, tool] of this.tools) {
      if (id === toolKey(sessionId, tool.toolCallId) && tool.content?.some(content =>
        content.type === "terminal" && "terminalId" in content && content.terminalId === terminal.terminalId)) this.showTool(sessionId, tool);
    }
    this.refreshBackground(sessionId);
    this.host.notifySessionUpdate();
  }

  private refreshBackground(sessionId: string) {
    const session = this.host.getSessions()[sessionId];
    if (!session) return;
    session.background = (this.background.get(sessionId) ?? []).flatMap((item): NonNullable<IAcpSession["background"]> => {
      if (item.type === "tool_call" && "toolCallId" in item && typeof item.toolCallId === "string") {
        const tool = this.tools.get(toolKey(sessionId, item.toolCallId));
        return [{ id: item.toolCallId, label: tool?.title ?? item.toolCallId, type: item.type, cancel: !!tool?.capabilities?.cancel }];
      }
      if (item.type === "terminal" && "terminalId" in item && typeof item.terminalId === "string") {
        const terminal = this.terminals.get(toolKey(sessionId, item.terminalId));
        return [{ id: item.terminalId, label: terminal?.command ?? "Terminal", type: item.type, cancel: !!terminal?.capabilities?.cancel }];
      }
      if (item.type === "subagent" && "sessionId" in item && typeof item.sessionId === "string") {
        return [{ id: item.sessionId, label: this.host.getSessions()[item.sessionId]?.name ?? item.sessionId, type: item.type }];
      }
      return [];
    });
  }

  cancelBackground = (sessionId: string, type: "tool_call" | "terminal", id: string) => {
    const connection = this.connection;
    if (!connection || !this.host.getSessions()[sessionId]?.background?.some(item => item.type === type && item.id === id && item.cancel)) return;
    const request = type === "tool_call"
      ? connection.agent.request(V2.methods.agent.toolCall.cancel, { sessionId, toolCallId: id })
      : connection.agent.request(V2.methods.agent.terminal.cancel, { sessionId, terminalId: id });
    void request.catch(err => { if (connection === this.connection) this.host.reportError(err); });
  };

  private buildApp() {
    return V2.client({ name: "Envim" })
      .onRequest(V2.methods.client.session.requestPermission, ({ params, signal }) => {
        const subject = params.subject;
        const tool = subject?.type === "tool_call" && "toolCall" in subject ? (subject as V2.ToolCallPermissionSubject).toolCall : undefined;
        return this.host.onRequestPermission({
          sessionId: params.sessionId,
          toolCall: {
            ...tool,
            toolCallId: tool?.toolCallId ?? `perm_${randomBytes(8).toString("hex")}`,
            title: params.title,
          } as AcpSDK.ToolCallUpdate,
          options: params.options as AcpSDK.PermissionOption[],
        }, signal);
      })
      .onRequest(V2.methods.client.elicitation.create, ({ params, signal }) => {
        return this.host.onCreateElicitation(params as AcpSDK.CreateElicitationRequest, signal) as Promise<V2.CreateElicitationResponse>;
      })
      .onNotification(V2.methods.client.elicitation.complete, ({ params }) => this.host.onCompleteElicitation(params))
      .onNotification(V2.methods.client.auth.statusUpdate, ({ params }) => this.host.onAuthStatus(params))
      .onNotification(V2.methods.client.quota.statusUpdate, ({ params }) => this.host.onQuotaStatus(params as AcpSDK.QuotaStatusResponse))
      .onNotification(V2.methods.client.session.update, ({ params }) => this.onUpdate(params));
  }

}
