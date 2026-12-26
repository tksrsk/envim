import { randomBytes } from "crypto";
import { constants } from "os";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";
import { neovimEvents } from "envim/shared/common/events";
import type { IAcpSession, IAcpTerminalOutput } from "envim/shared/common/types/acp";
import { McpServers } from "envim/mcp/main/servers";
import { browserScopes } from "envim/browser/main/tools/scopes";
import { sessionDirectories, addListedSession, clientInfo, listParams, stripAnsi, type AcpAdapter, type AcpHost, type InitialConfig } from "envim/acp/main/adapter";

export class AcpV1 implements AcpAdapter {
  readonly keepsSessionsAttached = false;
  private connection: AcpSDK.ClientConnection | null = null;
  private readonly attachingSessions = new Map<string, "load" | "resume">();
  private terminal: { [key: string]: IAcpTerminalOutput & { sessionId: string, promise: Promise<AcpSDK.WaitForTerminalExitResponse>, pid: number, killed?: boolean, outputByteLimit?: number | null, timer?: NodeJS.Timeout, resolve?: (response: AcpSDK.WaitForTerminalExitResponse) => void } } = {};

  constructor(private readonly host: AcpHost) {}

  async initialize(stream: AcpSDK.Stream) {
    const connection: AcpSDK.ClientConnection = this.buildApp().connect(stream);
    this.connection = connection;
    return connection.agent.request<AcpSDK.InitializeResponse>(AcpSDK.methods.agent.initialize, {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: true },
        auth: { terminal: true },
        elicitation: { form: {}, url: {} },
        session: { notices: {}, compaction: {} },
        plan: {}, subagents: {}, terminal: true,
      },
      clientInfo,
    });
  }

  dispose() {
    const connection = this.connection;
    this.connection = null;
    connection?.close();
    this.attachingSessions.clear();
    for (const terminal of Object.values(this.terminal)) {
      clearTimeout(terminal.timer);
      terminal.resolve?.({ exitCode: null, signal: null });
      if (terminal.pid) void this.host.workspace.emit.share(neovimEvents.request.functionCall, "jobstop", [terminal.pid]).catch(() => {});
    }
  }

  attachmentMode(sessionId: string) {
    return this.attachingSessions.get(sessionId);
  }

  forgetSession(sessionId: string) {
    this.attachingSessions.delete(sessionId);
  }

  authenticate(methodId: string) {
    return this.connection!.agent.request(AcpSDK.methods.agent.authenticate, { methodId });
  }

  logout() {
    return this.connection!.agent.request(AcpSDK.methods.agent.logout, {});
  }

  async quotaStatus() {
    if (!this.host.getState().initialize?.agentCapabilities?.quota) return;
    return this.connection!.agent.request(AcpSDK.methods.agent.quota.status, {});
  }

  private configValue({ configId, value }: InitialConfig) {
    return typeof value === "boolean" ? { configId, type: "boolean" as const, value } : { configId, value };
  }

  setConfig(sessionId: string, configId: string, value: string | boolean) {
    return this.connection!.agent.request(AcpSDK.methods.agent.session.setConfigOption, { sessionId, ...this.configValue({ configId, value }) });
  }

  async createSession(configOptions: InitialConfig[]) {
    this.host.changeStatus({ type: "workStarted" });
    const connection = this.connection!;
    await this.closeActiveSession();
    const browser = browserScopes.scope(this.host.workspace.id);
    const mcpServers = await McpServers.servers(this.host.workspace, this.host.getState().initialize, browser.id);
    const params: AcpSDK.NewSessionRequest = {
      cwd: this.host.workspace.cwd, mcpServers,
      ...await sessionDirectories(this.host, browser),
      ...(configOptions.length ? { configOptions: configOptions.map(this.configValue) } : {}),
    };
    const response = await connection.agent.request(AcpSDK.methods.agent.session.new, params);
    browser.bind(response.sessionId);
    return response;
  }

  async sessionOptions() {
    const response = await this.connection!.agent.request(AcpSDK.methods.agent.session.options, { cwd: this.host.workspace.cwd });
    return response.configOptions ?? [];
  }

  setTitle(sessionId: string, title: string) {
    return this.connection!.agent.request(AcpSDK.methods.agent.session.setTitle, { sessionId, title });
  }

  closeSession(sessionId: string) {
    return this.connection!.agent.request(AcpSDK.methods.agent.session.close, { sessionId });
  }

  archiveSession(sessionId: string, archived: boolean) {
    return this.connection!.agent.request(archived ? AcpSDK.methods.agent.session.archive : AcpSDK.methods.agent.session.unarchive, { sessionId });
  }

  async forkSession(sessionId: string) {
    this.host.changeStatus({ type: "workStarted" });
    const connection = this.connection!;
    const browser = browserScopes.scope(this.host.workspace.id);
    const mcpServers = await McpServers.servers(this.host.workspace, this.host.getState().initialize, browser.id);
    const response = await connection.agent.request(AcpSDK.methods.agent.session.fork, {
      sessionId, cwd: this.host.workspace.cwd, mcpServers, ...await sessionDirectories(this.host, browser),
    });
    browser.bind(response.sessionId);
    return response;
  }

  deleteSession(sessionId: string) {
    return this.connection!.agent.request(AcpSDK.methods.agent.session.delete, { sessionId });
  }

  private async callAgent<M extends AcpSDK.AgentRequestMethod>(method: M, params: AcpSDK.AgentRequestParamsByMethod[M]) {
    const connection = this.connection;
    if (!connection) return;
    try {
      const result = await connection.agent.request(method, params);
      if (connection === this.connection) return result;
    } catch (err) {
      if (connection === this.connection) this.host.reportError(err);
    }
    return undefined;
  }

  prompt(sessionId: string, prompt: AcpSDK.ContentBlock[]) {
    prompt.forEach(content => this.host.addMessage({ sessionId, update: { sessionUpdate: "user_message_chunk", content }}));
    this.host.changeStatus({ type: "workStarted" });
    void this.callAgent(AcpSDK.methods.agent.session.prompt, { sessionId, prompt }).then(result => {
      if (!result) return;

      if (result.stopReason !== "end_turn") {
        this.host.addMessage({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: result.stopReason } } });
      }
      this.host.clearTools();
      this.host.cancelPendingRequests();
      this.host.changeStatus({ type: "workFinished" });
      this.host.onTurnEnd(sessionId, result.stopReason);
    });
  }

  cancelPrompt(sessionId: string) {
    const connection = this.connection;
    if (!connection) return;
    this.host.cancelPendingRequests(sessionId);

    void connection.agent.notify(AcpSDK.methods.agent.session.cancel, { sessionId }).catch(err => {
      if (connection !== this.connection) return;
      if (!this.host.getSessions()[sessionId]?.subagent) this.host.changeStatus({ type: "workFinished" });
      this.host.notify("error", err instanceof Error ? err.message : String(err), sessionId);
    });
  }

  private async closeActiveSession() {
    const sessionId = this.host.getState().sessionId;
    if (!sessionId || !this.connection || !this.host.getState().initialize?.agentCapabilities?.sessionCapabilities?.close) return;
    this.host.cancelPendingRequests(sessionId);
    this.host.resetChildActivity(sessionId, true);
    const connection = this.connection;
    await connection.agent.request(AcpSDK.methods.agent.session.close, { sessionId });
    browserScopes.release(this.host.workspace.id, sessionId);
    if (connection === this.connection) this.host.resetChildActivity(sessionId, true);
  }

  async switchSession(session: IAcpSession) {
    const sessionId = session.id;
    if (!this.connection || this.attachingSessions.size) return;

    await this.closeActiveSession();
    if (!this.connection) return;

    if (
      (session.loaded && this.host.getState().initialize?.agentCapabilities?.sessionCapabilities?.resume) ||
      (!session.loaded && this.host.getState().initialize?.agentCapabilities?.loadSession)
    ) {
      const browser = browserScopes.scope(this.host.workspace.id, sessionId);
      const mcpServers = await McpServers.servers(this.host.workspace, this.host.getState().initialize, browser.id);
      const directories = await sessionDirectories(this.host, browser);
      if (!this.connection) return;
      const operation = session.loaded ? "resume" : "load";
      const method = AcpSDK.methods.agent.session[operation];
      this.host.resetChildActivity(sessionId);
      this.attachingSessions.set(sessionId, operation);
      const connection = this.connection;

      this.host.changeStatus({ type: "sessionLoading", sessionId });
      void this.callAgent(method, {
        sessionId, cwd: this.host.workspace.cwd, mcpServers, ...directories,
      }).then(response => {
        if (connection !== this.connection || this.attachingSessions.get(sessionId) !== operation) return;
        this.attachingSessions.delete(sessionId);
        if (!response) {
          this.host.resetChildActivity(sessionId, true);
          return;
        }

        session.loaded = true;
        session.configOptions = response.configOptions || [];
        this.host.changeStatus({ type: "workFinished" });
        this.host.notifySessionUpdate();
      });

    } else {
      this.host.changeStatus({ type: "sessionSelected", sessionId });
      this.host.notifySessionUpdate();
    }
  }

  listSessions() {
    if (!this.connection) return;

    if (this.host.getState().initialize?.agentCapabilities?.sessionCapabilities?.list) {
      this.host.changeStatus({ type: "workStarted" });
      void this.callAgent(AcpSDK.methods.agent.session.list, listParams(this.host)).then(response => {
        if (!response) return;

        response.sessions.forEach(session => addListedSession(this.host, session));

        this.host.notifySessionUpdate();
        this.host.changeStatus({ type: "workFinished" });
      });
    }
  }

  terminalExit = (data: { terminalId: string; exitCode: number }) => {
    const terminal = this.terminal[data.terminalId];

    if (terminal) {
      const signal = terminal.killed && data.exitCode > 128
        ? Object.entries(constants.signals).find(([, num]) => num === data.exitCode - 128)?.[0]
        : undefined;

      terminal.pid = 0;
      terminal.exitStatus = signal ? { exitCode: null, signal } : { exitCode: data.exitCode ?? null, signal: null };
      terminal.resolve?.(terminal.exitStatus);
      this.notifyTerminalOutput(data.terminalId);
    }
  }

  terminalOutput = (data: { terminalId: string; output: string }) => {
    const terminal = this.terminal[data.terminalId];

    if (terminal) {
      terminal.output += data.output;

      if (terminal.outputByteLimit != null && Buffer.byteLength(terminal.output) > terminal.outputByteLimit) {
        const bytes = Buffer.from(terminal.output);
        let start = bytes.length - terminal.outputByteLimit;

        while (start < bytes.length && bytes[start] >= 0x80 && bytes[start] <= 0xbf) start++;

        terminal.output = bytes.subarray(start).toString();
        terminal.truncated = true;
      }

      terminal.timer ??= setTimeout(() => this.notifyTerminalOutput(data.terminalId), 100);
    }
  }

  private async onReadTextFile(params: AcpSDK.ReadTextFileRequest): Promise<AcpSDK.ReadTextFileResponse> {
    const lines = await this.host.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_read_text_file", [params.path, params.line ?? 1, params.limit ?? -1]);

    if (!Array.isArray(lines)) throw AcpSDK.RequestError.resourceNotFound(`file://${params.path}`);

    return { content: lines.join("\n") };
  }

  private async onWriteTextFile(params: AcpSDK.WriteTextFileRequest): Promise<AcpSDK.WriteTextFileResponse> {
    const error = await this.host.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_write_text_file", [params.path, params.content]);

    if (typeof error === "string") throw AcpSDK.RequestError.internalError(undefined, error);

    return {};
  }

  private async onCreateTerminal(params: AcpSDK.CreateTerminalRequest): Promise<AcpSDK.CreateTerminalResponse> {
    const terminalId = `term_${randomBytes(8).toString("hex")}`;
    const command = params.args?.length ? [params.command, ...params.args] : params.command;
    const env = params.env?.reduce((envs, v) => ({ ...envs, [v.name]: v.value }), {} as Record<string, string>);
    let cwd = params.cwd || undefined;
    if (!cwd && this.host.getSessions()[params.sessionId]?.subagent) {
      let child = this.host.getSessions()[params.sessionId]?.subagent;
      while (child && !cwd) {
        cwd = child.cwd ?? undefined;
        child = this.host.getSessions()[child.parentId]?.subagent;
      }
      cwd ??= this.host.workspace.cwd || undefined;
    }
    const opts = { cwd, env };

    let resolve!: (response: AcpSDK.WaitForTerminalExitResponse) => void;
    const promise = new Promise<AcpSDK.WaitForTerminalExitResponse>((res) => { resolve = res; });

    this.terminal[terminalId] = {
      sessionId: params.sessionId,
      promise,
      resolve,
      output: "",
      truncated: false,
      pid: 0,
      outputByteLimit: params.outputByteLimit,
    };

    const pid = await this.host.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_terminal_start", [terminalId, command, opts]) as number | null;

    if (!pid || pid < 0) {
      delete(this.terminal[terminalId]);
      throw AcpSDK.RequestError.internalError(undefined, `Failed to start command: ${Array.isArray(command) ? command.join(" ") : command}`);
    }

    if (!this.connection) {
      await this.host.workspace.emit.share(neovimEvents.request.functionCall, "jobstop", [pid]);
      throw AcpSDK.RequestError.resourceNotFound(terminalId);
    }
    this.terminal[terminalId].pid = pid;

    return { terminalId };
  }

  private getTerminal(terminalId: string) {
    const terminal = this.terminal[terminalId];

    if (!terminal) throw AcpSDK.RequestError.resourceNotFound(terminalId);

    return terminal;
  }

  private async onAcpTerminalOutputRequest(params: AcpSDK.TerminalOutputRequest): Promise<AcpSDK.TerminalOutputResponse> {
    const { output, truncated, exitStatus } = this.getTerminal(params.terminalId);

    return { output, truncated, exitStatus };
  }

  private async onWaitForTerminalExit(params: AcpSDK.WaitForTerminalExitRequest): Promise<AcpSDK.WaitForTerminalExitResponse> {
    return this.getTerminal(params.terminalId).promise;
  }

  private async onKillTerminal(params: AcpSDK.KillTerminalRequest): Promise<AcpSDK.KillTerminalResponse> {
    const terminal = this.getTerminal(params.terminalId);

    if (terminal.pid) {
      terminal.killed = true;
      await this.host.workspace.emit.share(neovimEvents.request.functionCall, "jobstop", [terminal.pid]);
    }

    return {};
  }

  private async onReleaseTerminal(params: AcpSDK.ReleaseTerminalRequest): Promise<AcpSDK.ReleaseTerminalResponse> {
    const { pid } = this.getTerminal(params.terminalId);

    pid && await this.host.workspace.emit.share(neovimEvents.request.functionCall, "jobstop", [pid]);
    this.notifyTerminalOutput(params.terminalId);
    delete(this.terminal[params.terminalId]);

    return {};
  }

  decorateTool(toolCall: AcpSDK.ToolCallUpdate): AcpSDK.ToolCallUpdate {
    const terminals = (toolCall.content || [])
      .flatMap(content => content.type === "terminal" && this.terminal[content.terminalId] ? [content.terminalId] : [])
      .reduce((terminals, terminalId) => {
        const { output, truncated, exitStatus } = this.terminal[terminalId];
        return { ...terminals, [terminalId]: { output: stripAnsi(output), truncated, exitStatus } };
      }, {} as Record<string, IAcpTerminalOutput>);

    if (!Object.keys(terminals).length) return toolCall;

    return { ...toolCall, _meta: { ...toolCall._meta, terminals: { ...(toolCall._meta?.terminals as object | undefined), ...terminals } } };
  }

  private notifyTerminalOutput(terminalId: string) {
    const terminal = this.terminal[terminalId];

    if (!terminal) return;

    clearTimeout(terminal.timer);
    terminal.timer = undefined;

    for (const entry of Object.values(this.host.getTools())) {
      if (entry.sessionId !== terminal.sessionId || !entry.update.content?.some(content =>
        content.type === "terminal" && content.terminalId === terminalId)) continue;

      entry.update = this.decorateTool(entry.update);
      this.host.addMessage({ sessionId: entry.sessionId, update: { sessionUpdate: "tool_call_update", ...entry.update } });
    }
  }

  private buildApp() {
    return AcpSDK.client({ name: "Envim" })
      .onRequest(AcpSDK.methods.client.fs.readTextFile, ctx => this.onReadTextFile(ctx.params))
      .onRequest(AcpSDK.methods.client.fs.writeTextFile, ctx => this.onWriteTextFile(ctx.params))
      .onRequest(AcpSDK.methods.client.terminal.create, ctx => this.onCreateTerminal(ctx.params))
      .onRequest(AcpSDK.methods.client.terminal.output, ctx => this.onAcpTerminalOutputRequest(ctx.params))
      .onRequest(AcpSDK.methods.client.terminal.waitForExit, ctx => this.onWaitForTerminalExit(ctx.params))
      .onRequest(AcpSDK.methods.client.terminal.kill, ctx => this.onKillTerminal(ctx.params))
      .onRequest(AcpSDK.methods.client.terminal.release, ctx => this.onReleaseTerminal(ctx.params))
      .onRequest(AcpSDK.methods.client.session.requestPermission, ctx => this.host.onRequestPermission(ctx.params, ctx.signal))
      .onRequest(AcpSDK.methods.client.elicitation.create, ctx => this.host.onCreateElicitation(ctx.params, ctx.signal))
      .onNotification(AcpSDK.methods.client.elicitation.complete, ctx => this.host.onCompleteElicitation(ctx.params))
      .onNotification(AcpSDK.methods.client.quota.statusUpdate, ctx => this.host.onQuotaStatus(ctx.params))
      .onNotification(AcpSDK.methods.client.session.update, ctx => this.host.onSessionUpdate(ctx.params));
  }

}
