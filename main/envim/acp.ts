import { randomBytes } from "crypto";
import { constants } from "os";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { IAcpRegistry, IAcpRegistryAgent, IPermissionRequest, IElicitationRequest, IAcpStatus, IAcpSession, IAcpTerminalOutput } from "common/interface";

import { Emit } from "main/emit";
import { Mcp } from "main/mcp";
import { Workspace } from "main/envim/workspace";

const ACP_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

export class Acp {
  private static registry: IAcpRegistry = { npx: [], uvx: [], binary: [] };
  private static registryLoaded = false;

  private state: IAcpStatus = { status: "disconnected" };
  private connection: AcpSDK.ClientConnection | null = null;
  private sessions: Record<string, IAcpSession> = Object.create(null);
  private tool: Record<string, { sessionId: string; update: AcpSDK.ToolCallUpdate }> = {};
  private readonly attachingSessions = new Map<string, "load" | "resume">();
  private terminal: { [key: string]: IAcpTerminalOutput & { sessionId: string, promise: Promise<AcpSDK.WaitForTerminalExitResponse>, pid: number, killed?: boolean, outputByteLimit?: number | null, timer?: NodeJS.Timeout, resolve?: (response: AcpSDK.WaitForTerminalExitResponse) => void } } = {};
  private permission: Record<string, { sessionId: string; resolve: (response: AcpSDK.RequestPermissionResponse) => void }> = {};
  private elicitation: { [key: string]: { request: IElicitationRequest, resolve: (response: AcpSDK.CreateElicitationResponse) => void } } = {};
  private readonly lastMessageIds = new Map<string, { kind: string; id: string }>();
  private stdoutPush?: (data: string) => void;

  constructor(private readonly workspace: Workspace) {
    this.workspace.emit.share("neovim:luafile", "acp.lua");
    this.workspace.emit.on("acp:agent:start", this.onAcpAgentStart);
    this.workspace.emit.on("acp:agent:stop", this.onAcpAgentStop);
    this.workspace.emit.on("acp:auth:authenticate", this.onAcpAuthAuthenticate);
    this.workspace.emit.on("acp:auth:logout", this.onAcpAuthLogout);
    this.workspace.emit.on("acp:elicitation:response", this.onAcpElicitationResponse);
    this.workspace.emit.on("acp:exited", this.onAcpExited);
    this.workspace.emit.on("acp:follow:toggle", this.onAcpFollowToggle);
    this.workspace.emit.on("acp:permission:response", this.onAcpPermissionResponse);
    this.workspace.emit.on("acp:prompt:cancel", this.onAcpPromptCancel);
    this.workspace.emit.on("acp:prompt:send", this.onAcpPromptSend);
    this.workspace.emit.on("acp:session:config", this.onAcpSessionConfig);
    this.workspace.emit.on("acp:session:create", this.onAcpSessionCreate);
    this.workspace.emit.on("acp:session:delete", this.onAcpSessionDelete);
    this.workspace.emit.on("acp:session:fork", this.onAcpSessionFork);
    this.workspace.emit.on("acp:session:switch", this.onAcpSessionSwitch);
    this.workspace.emit.on("acp:stdout", this.onAcpStdout);
    this.workspace.emit.on("acp:terminal:exit", this.onAcpTerminalExit);
    this.workspace.emit.on("acp:terminal:output", this.onAcpTerminalOutput);
    this.workspace.emit.on("acp:toggle", this.onAcpToggle);
  }

  private setNotice(notice?: AcpSDK.Notice) {
    this.workspace.emit.update("acp:notice:changed", false, notice);
  }

  private setState(state: IAcpStatus) {
    this.state = state;
    this.workspace.emit.update("acp:status:changed", false, this.state);
  }

  private async loadRegistry() {
    if (!Acp.registryLoaded) {
      const response = await fetch(ACP_REGISTRY_URL);

      if (response.ok) {
        const support = await this.workspace.emit.share("neovim:function", "EnvimAcpBinarySupport", []) as {
          npx?: boolean;
          uvx?: boolean;
          platform?: string;
          tar?: boolean;
          unzip?: boolean;
        };
        Acp.registry = ((await response.json() as { agents: IAcpRegistryAgent[] }).agents)
          .reduce<IAcpRegistry>((registry, agent) => {
            if (!agent.name || !agent.distribution) return registry;

            const { npx, uvx, binary: binaries } = agent.distribution;
            const binary = support.platform ? binaries?.[support.platform] : undefined;
            const extension = binary?.archive.replace(/[?#].*$/, "").replace(/\.(?:tar\.[a-z0-9]+|tgz)$/i, ".tar").match(/\.([a-z0-9]+)$/i)?.pop()?.toLowerCase();
            const format = extension === "tar" || extension === "zip" ? extension : "binary";

            if (support.npx && npx) {
              registry.npx.push({
                ...agent,
                package: {
                  command: ["npx", "--yes", npx.package, ...(npx.args || [])],
                  ...(npx.env ? { env: npx.env } : {})
                }
              });
            } else if (support.uvx && uvx) {
              registry.uvx.push({
                ...agent,
                package: {
                  command: ["uvx", uvx.package, ...(uvx.args || [])],
                  ...(uvx.env ? { env: uvx.env } : {})
                }
              });
            } else if (binary && (format === "binary" || (format === "tar" && support.tar) || (format === "zip" && support.unzip))) {
              registry.binary.push({
                ...agent,
                package: {
                  command: [binary.cmd, ...(binary.args || [])],
                  ...(binary.env ? { env: binary.env } : {}),
                  archive: binary.archive
                }
              });
            }

            return registry;
          }, { npx: [], uvx: [], binary: [] });
        Object.values(Acp.registry).forEach(agents => agents.sort((a, b) => a.name.localeCompare(b.name)));
        Acp.registryLoaded = true;
      }
    }

    return Acp.registry;
  }

  private onSessionUpdate(params: AcpSDK.SessionNotification): void {
    const { sessionId, update } = params;
    const session = this.sessions[sessionId];
    const isSubagentEvent = update.sessionUpdate === "subagent_update"
      || update.sessionUpdate === "session_message" || update.sessionUpdate === "session_message_chunk";
    if (!sessionId || (sessionId !== this.state.sessionId && !session?.subagent && !(isSubagentEvent && session?.loaded))) return;

    if (update.sessionUpdate === "subagent_update") {
      const { sessionUpdate: _, ...patch } = update;
      const child = this.sessions[patch.sessionId];
      if (patch.sessionId === sessionId || (child && child.subagent?.parentId !== sessionId)) return;
      const attaching = this.attachingSessions.get(this.rootSessionId(sessionId));
      const subagent = { ...child?.subagent, ...patch, parentId: sessionId };
      if (attaching === "load") {
        subagent.state = undefined;
        subagent.capabilities = undefined;
      }
      const childSession = child ?? { id: patch.sessionId, loaded: true, commands: [], configOptions: [], plan: [] };
      this.sessions[patch.sessionId] = { ...childSession, name: subagent.title || patch.sessionId, subagent };
      if (subagent.state?.state !== child?.subagent?.state?.state) this.lastMessageIds.delete(patch.sessionId);
      if (subagent.state?.state === "idle" && subagent.state.stopReason === "cancelled") {
        this.cancelPendingRequests(patch.sessionId);
      }
      this.notifySessionUpdate();
      if (!child) this.addMessage(params);
      return;
    }

    if (params.update.sessionUpdate === "notice" && sessionId === this.state.sessionId) {
      this.setNotice(params.update);
      return;
    }

    if (
      !this.onToolCallUpdate(params) &&
      !this.onPlanUpdate(params) &&
      !this.onAvailableCommandsUpdate(params) &&
      !this.onConfigOptionUpdate(params) &&
      !this.onSessionInfoUpdate(params) &&
      !this.onUsageUpdate(params)
    ) {
      this.addMessage(params);
    }

    this.notifySessionUpdate();
  }

  private toolKey(sessionId: string, toolCallId: string): string {
    return JSON.stringify([sessionId, toolCallId]);
  }

  private processToolUpdate(sessionId: string, toolCall: AcpSDK.ToolCallUpdate) {
    const key = this.toolKey(sessionId, toolCall.toolCallId);
    const prev = this.tool[key]?.update || { _meta: {} };

    toolCall = this.withTerminalOutput({ ...prev, ...toolCall, _meta: { ...prev._meta, ...(toolCall._meta || {}) } });

    if (!toolCall._meta!.start && toolCall.status !== "pending") {
      toolCall._meta!.start = Date.now();
    }
    if (toolCall.status !== "pending" && toolCall._meta!.start) {
      toolCall._meta!.executionTime = ((Date.now() - (toolCall._meta!.start as number)) / 1000).toFixed(1);
    }

    this.tool[key] = { sessionId, update: toolCall };

    if (sessionId === this.state.sessionId) this.followToolCall(toolCall);

    this.addMessage({
      sessionId,
      update: { sessionUpdate: "tool_call_update", ...toolCall }
    });

    if (toolCall.status === "completed" || toolCall.status === "failed") {
      delete this.tool[key];
    }
  }

  private withTerminalOutput(toolCall: AcpSDK.ToolCallUpdate): AcpSDK.ToolCallUpdate {
    const terminals = (toolCall.content || [])
      .flatMap(content => content.type === "terminal" && this.terminal[content.terminalId] ? [content.terminalId] : [])
      .reduce((terminals, terminalId) => {
        const { output, truncated, exitStatus } = this.terminal[terminalId];
        // eslint-disable-next-line no-control-regex -- ANSI escape sequences use control characters.
        const display = output.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");

        return { ...terminals, [terminalId]: { output: display, truncated, exitStatus } };
      }, {} as Record<string, IAcpTerminalOutput>);

    if (!Object.keys(terminals).length) return toolCall;

    return { ...toolCall, _meta: { ...toolCall._meta, terminals: { ...(toolCall._meta?.terminals as object | undefined), ...terminals } } };
  }

  private notifyTerminalOutput(terminalId: string) {
    const terminal = this.terminal[terminalId];

    if (!terminal) return;

    clearTimeout(terminal.timer);
    terminal.timer = undefined;

    for (const entry of Object.values(this.tool)) {
      if (entry.sessionId !== terminal.sessionId || !entry.update.content?.some(content =>
        content.type === "terminal" && content.terminalId === terminalId)) continue;

      entry.update = this.withTerminalOutput(entry.update);
      this.addMessage({ sessionId: entry.sessionId, update: { sessionUpdate: "tool_call_update", ...entry.update } });
    }
  }

  private followToolCall(toolCall: AcpSDK.ToolCallUpdate) {
    const location = toolCall.locations?.[0];
    const uri = location && `file://${location.path}#L${location.line}`;

    if (this.state.follow === undefined || !uri || uri === this.state.follow || ["completed", "failed"].includes(toolCall.status || "")) return;

    this.state.follow = uri;
    this.workspace.emit.share("neovim:function", "EnvimOpenFile", [uri]);
  }

  private onToolCallUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "tool_call" && params.update.sessionUpdate !== "tool_call_update") {
      return false;
    }

    this.processToolUpdate(params.sessionId, params.update);

    return true;
  }

  private callAgent<M extends AcpSDK.AgentRequestMethod>(
    method: M,
    params: AcpSDK.AgentRequestParamsByMethod[M],
  ): Promise<AcpSDK.AgentRequestResponsesByMethod[M] | void> {
    if (!this.connection) return Promise.resolve();

    return (this.connection.agent.request(method, params)).catch(err => {
      const autherror = this.state.initialize?.authMethods?.length && err instanceof AcpSDK.RequestError && err.code === -32000;
      const status = autherror || this.state.agent?.auth ? "authenticating" : "connected";

      this.setState({ ...this.state, status });
      this.setNotice({ severity: "error", title: err instanceof Error ? err.message : String(err) });
    });
  }

  private onAcpAgentStart = async (agent: IAcpRegistryAgent) => {
    this.setNotice();
    this.setState({ status: agent.auth ? "authenticating" : "connecting", agent });

    const result = await this.workspace.emit.share("neovim:function", "EnvimAcpStart", [agent]);

    if (result === "executed" && !agent.auth) {
      if (!this.connection) {
        const stream = this.createStream();

        this.connection = this.buildApp().connect(stream);
      }

      this.callAgent(AcpSDK.methods.agent.initialize, {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          auth: { terminal: true },
          elicitation: { form: {}, url: {} },
          session: { notices: {}, compaction: {} },
          plan: {},
          subagents: {},
          terminal: true
        },
        clientInfo: {
          name: "Envim",
          title: "Envim Editor",
          version: "1.0.0"
        }
      }).then(initialize => {
        if (!initialize) return;

        this.setState({ ...this.state, initialize, status: "connected" });
        this.listSession();
      });
    } else if (result !== "executed") {
      this.setState(result === "initialized" ? { ...this.state, status: "connected" } : { status: "disconnected" });
    }
  }

  private onAcpAgentStop = () => {
    this.setNotice();
    this.setState({ status: "disconnected" });

    this.workspace.emit.share("neovim:function", "EnvimAcpStop", []);
  }

  private onAcpAuthAuthenticate = (methodId: string, _?: string, env?: { [key: string]: string }) => {
    if (!this.connection) return;

    const agent = this.state.agent!;
    const selectedAgent = { ...agent, auth: this.state.initialize?.authMethods?.find(method => method.id === methodId) };
    const type = (selectedAgent.auth as { type?: string } | undefined)?.type;

    if (type === "env_var") {
      if (!env) return;

      const restarted = { ...agent, package: { ...agent.package, env: { ...agent.package.env, ...env } } };
      this.workspace.emit.share("neovim:function", "EnvimAcpStop", []).then(() => this.onAcpAgentStart(restarted));
    } else if (type === "terminal") {
      this.workspace.emit.share("neovim:function", "EnvimAcpStop", []).then(() => {
        this.onAcpAgentStart(selectedAgent);
      });
    } else {
      this.setNotice();
      this.setState({ ...this.state, agent: selectedAgent });
      this.callAgent(AcpSDK.methods.agent.authenticate, { methodId }).then(response => {
        this.setState({ ...this.state, agent, status: response ? "connected" : "authenticating" });
        if (response) this.listSession();
      });
    }
  }

  private onAcpAuthLogout = () => {
    if (!this.connection) return;

    this.setNotice();
    this.callAgent(AcpSDK.methods.agent.logout, {}).then(() => {
      this.setState({ ...this.state, status: "authenticating" });
    });
  }

  private onAcpElicitationResponse = (requestId: string, action?: AcpSDK.CreateElicitationResponse["action"], content?: AcpSDK.ElicitationAcceptAction["content"]): void => {
    const elicitation = this.elicitation[requestId];

    if (!elicitation || !action) {
      return;
    }

    const response = { action, ...(content && { content }) } as AcpSDK.CreateElicitationResponse;

    const { params } = elicitation.request;

    elicitation.resolve(response);
    delete(this.elicitation[requestId]);

    if (this.state.elicitation?.requestId === requestId) {
      this.setState({ ...this.state, elicitation: undefined });
    }

    const tool = Object.values(this.tool).find(({ update }) =>
      (update._meta?.elicitationRequest as IElicitationRequest | undefined)?.requestId === requestId
    )?.update;

    if (tool && "sessionId" in params) {
      delete(tool._meta!.elicitationRequest);

      if (tool.toolCallId === requestId) {
        tool.status = response.action !== "accept" ? "failed" : params.mode === "url" ? "in_progress" : "completed";
      }

      this.processToolUpdate(params.sessionId, tool);
    }

    if (response.action === "accept" && params.mode === "url") {
      Emit.share("browser:open", params.url);
    }
  }

  private onAcpExited = (code: number) => {
    if ((this.state.agent?.auth as { type?: string } | undefined)?.type === "terminal" && code === 0) {
      const { auth, ...agent } = this.state.agent!;
      void this.onAcpAgentStart(agent);
      return;
    }
    this.cancelPendingRequests();
    this.tool = {};
    this.attachingSessions.clear();
    this.lastMessageIds.clear();
    this.sessions = Object.create(null);

    this.setState({ status: "disconnected" });
    if (code === 0) this.setNotice();
    this.notifySessionUpdate();
  }

  private onAcpFollowToggle = () => {
    this.setState({ ...this.state, follow: this.state.follow === undefined ? "" : undefined });
  }

  private onAcpPermissionResponse = (requestId: string, optionId: string): void => {
    const pending = this.permission[requestId];
    if (!pending) return;

    pending.resolve(optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
    delete this.permission[requestId];

    const tool = Object.values(this.tool).find(({ update }) =>
      (update._meta?.permissionRequest as IPermissionRequest | undefined)?.requestId === requestId
    );
    if (tool) {
      delete tool.update._meta!.permissionRequest;
      this.processToolUpdate(tool.sessionId, tool.update);
    }
  }

  private onAcpPromptCancel = (sessionId: string) => {
    if (!this.connection) return;

    const child = this.sessions[sessionId]?.subagent;
    if (child ? !child.capabilities?.cancel || this.attachingSessions.has(this.rootSessionId(sessionId)) : sessionId !== this.state.sessionId) return;
    this.cancelPendingRequests(sessionId);

    this.connection.agent.notify(AcpSDK.methods.agent.session.cancel, { sessionId }).catch(err => {
      if (!child) this.setState({ ...this.state, status: "connected" });
      this.setNotice({ severity: "error", title: err instanceof Error ? err.message : String(err) });
    });
  }

  private onAcpPromptSend = (sessionId: string, text: string, files: string[] = [], attachments: AcpSDK.ContentBlock[] = []) => {
    this.lastMessageIds.delete(sessionId);

    if (!sessionId) {
      this.onAcpSessionCreate()?.then(() => this.onAcpPromptSend(this.state.sessionId!, text, files, attachments));
      return;
    }

    if (!this.connection || !this.sessions[sessionId] || this.sessions[sessionId].subagent) return;

    const { image, embeddedContext } = this.state.initialize?.agentCapabilities?.promptCapabilities || {};
    const prompt: AcpSDK.ContentBlock[] = [
      ...(text ? [{ type: "text" as "text", text }] : []),
      ...files.map(file => ({ type: "resource_link" as "resource_link", uri: `file://${file}`, name: file.split("/").pop() || file })),
      ...attachments.filter(attachment => attachment.type === "image" ? image : embeddedContext),
    ];

    this.setNotice();
    prompt.forEach(content => this.addMessage({ sessionId, update: { sessionUpdate: "user_message_chunk", content }}));
    this.setState({ ...this.state, status: "processing" });
    this.callAgent(AcpSDK.methods.agent.session.prompt, { sessionId, prompt }).then(result => {
      if (!result) return;

      if (result && result.stopReason !== "end_turn") {
        this.addMessage({ sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: result.stopReason } } });
      }
      this.tool = {};
      this.cancelPendingRequests();
      this.setState({ ...this.state, status: "connected" });
    });
  }

  private onAcpSessionConfig = (configId: string, value: string | boolean) => {
    if (!this.connection || !this.state.sessionId) return;

    const sessionId = this.state.sessionId;
    const params = typeof value === "boolean"
      ? { sessionId, configId, type: "boolean" as const, value }
      : { sessionId, configId, value };

    this.callAgent(AcpSDK.methods.agent.session.setConfigOption, params).then(response => {
      if (!response) return;

      const session = this.sessions[sessionId];
      if (session) {
        session.configOptions = response.configOptions;
        this.notifySessionUpdate();
      }
    });
  }

  private onAcpSessionCreate = async () => {
    if (!this.connection) return;

    this.setNotice();
    this.setState({ ...this.state, status: "processing" });

    await this.closeActiveSession();

    return this.callAgent(AcpSDK.methods.agent.session.new, {
      cwd: this.workspace.cwd,
      mcpServers: await Mcp.servers(this.workspace, this.state.initialize),
    }).then(response => {
      if (!response) return;

      const session: IAcpSession = {
        id: response.sessionId,
        name: `Session ${new Date().toLocaleTimeString()}`,
        loaded: true,
        configOptions: response.configOptions || [],
        commands: [],
        plan: [],
      };

      this.sessions[session.id] = session;
      this.setState({ ...this.state, status: "connected", sessionId: session.id });
      this.notifySessionUpdate();
    });
  }

  private rootSessionId(sessionId: string): string {
    let parentId = this.sessions[sessionId]?.subagent?.parentId;
    while (parentId) {
      sessionId = parentId;
      parentId = this.sessions[sessionId]?.subagent?.parentId;
    }
    return sessionId;
  }

  private resetChildActivity(rootId: string, cancelRequests = false) {
    for (const session of Object.values(this.sessions)) {
      if (!session.subagent || this.rootSessionId(session.id) !== rootId) continue;
      session.subagent = { ...session.subagent, state: undefined, capabilities: undefined };
      session.configOptions = [];
      if (cancelRequests) this.cancelPendingRequests(session.id);
    }
    this.notifySessionUpdate();
  }

  private async closeActiveSession() {
    const sessionId = this.state.sessionId;
    if (!sessionId || !this.connection || !this.state.initialize?.agentCapabilities?.sessionCapabilities?.close) return;
    this.cancelPendingRequests(sessionId);
    this.resetChildActivity(sessionId, true);
    await this.connection.agent.request(AcpSDK.methods.agent.session.close, { sessionId });
    this.resetChildActivity(sessionId, true);
  }

  private removeSession(sessionId: string) {
    this.attachingSessions.delete(sessionId);
    this.cancelPendingRequests(sessionId);
    this.lastMessageIds.delete(sessionId);
    for (const [key, tool] of Object.entries(this.tool)) {
      if (tool.sessionId === sessionId) delete this.tool[key];
    }
    delete this.sessions[sessionId];
    for (const session of Object.values(this.sessions)) {
      if (session.subagent?.parentId === sessionId) this.removeSession(session.id);
    }
  }

  private onAcpSessionDelete = (sessionId: string) => {
    if (this.sessions[sessionId]?.subagent) return;
    if (!this.connection) return;

    this.callAgent(AcpSDK.methods.agent.session.delete, { sessionId });
    this.removeSession(sessionId);

    this.setState({ ...this.state, status: "connected", ...(this.state.sessionId === sessionId ? { sessionId: undefined } : {}) });
    this.notifySessionUpdate();
  }

  private onAcpSessionFork = async (sessionId: string) => {
    if (!this.connection || !this.sessions[sessionId] || this.sessions[sessionId].subagent) return;

    this.setState({ ...this.state, status: "processing" });

    return this.callAgent(AcpSDK.methods.agent.session.fork, {
      sessionId,
      cwd: this.workspace.cwd,
      mcpServers: await Mcp.servers(this.workspace, this.state.initialize),
    }).then(response => {
      if (!response) return;

      const session: IAcpSession = {
        id: response.sessionId,
        name: `Fork of ${this.sessions[sessionId].name}`,
        loaded: false,
        configOptions: response.configOptions || [],
        commands: [],
        plan: [],
      };

      this.sessions[session.id] = session;
      this.setState({ ...this.state, status: "connected" });
      this.notifySessionUpdate();
      this.onAcpSessionSwitch(session.id);
    });
  }

  private onAcpSessionSwitch = async (sessionId: string) => {
    const session = this.sessions[sessionId];

    if (!session || session.subagent || !this.connection || this.attachingSessions.size) return;

    await this.closeActiveSession();

    if (
      (session.loaded && this.state.initialize?.agentCapabilities?.sessionCapabilities?.resume) ||
      (!session.loaded && this.state.initialize?.agentCapabilities?.loadSession)
    ) {
      const mcpServers = await Mcp.servers(this.workspace, this.state.initialize);
      const operation = session.loaded ? "resume" : "load";
      const method = AcpSDK.methods.agent.session[operation];
      this.resetChildActivity(sessionId);
      this.attachingSessions.set(sessionId, operation);
      const connection = this.connection;

      if (sessionId !== this.state.sessionId) this.setNotice();
      this.setState({ ...this.state, status: "processing", sessionId });
      this.callAgent(method, {
        sessionId, cwd: this.workspace.cwd, mcpServers
      }).then(response => {
        if (connection !== this.connection || this.attachingSessions.get(sessionId) !== operation) return;
        this.attachingSessions.delete(sessionId);
        if (!response) {
          this.resetChildActivity(sessionId, true);
          return;
        }

        session.loaded = true;
        session.configOptions = response.configOptions || [];
        this.setState({ ...this.state, status: "connected" });
        this.notifySessionUpdate();
      });

    } else {
      if (sessionId !== this.state.sessionId) this.setNotice();
      this.setState({ ...this.state, sessionId });
      this.notifySessionUpdate();
    }
  }

  private onAcpStdout = (data: string) => {
    this.stdoutPush?.(data);
  }

  private onAcpTerminalExit = (data: { terminalId: string; exitCode: number }) => {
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

  private onAcpTerminalOutput = (data: { terminalId: string; output: string }) => {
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

  private onAcpToggle = async (): Promise<void> => {
    this.workspace.emit.send("acp:toggle", await this.loadRegistry());
  }

  addMessage(notification: AcpSDK.SessionNotification) {
    const update = notification.update;
    const isChunk = update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk";

    if (isChunk) {
      if (!update.messageId) {
        const kind = `${update.sessionUpdate}_${update.content.type}`;
        const previous = this.lastMessageIds.get(notification.sessionId);
        update.messageId = previous?.kind === kind ? previous.id : `msg_${randomBytes(8).toString("hex")}`;
        this.lastMessageIds.set(notification.sessionId, { kind, id: update.messageId });
      }
    }

    this.workspace.emit.send("acp:message:added", notification);
  }

  private notifySessionUpdate(): void {
    this.workspace.emit.update("acp:session:update", false, this.state.sessionId, Object.values(this.sessions));
  }

  listSession() {
    if (!this.connection) return;

    if (this.state.initialize?.agentCapabilities?.sessionCapabilities?.list) {
      this.setState({ ...this.state, status: "processing" });
      this.callAgent(AcpSDK.methods.agent.session.list, { cwd: this.workspace.cwd }).then(response => {
        if (!response) return;

        response.sessions.forEach(session => {
          if (!this.sessions[session.sessionId]) {
            this.sessions[session.sessionId] = {
              id: session.sessionId,
              name: session.title || session.updatedAt || session.sessionId,
              loaded: false,
              commands: [],
              configOptions: [],
              plan: [],
            };
          }
        });

        this.notifySessionUpdate();
        this.setState({ ...this.state, status: "connected" });
      });
    }
  }

  private onPlanUpdate(params: AcpSDK.SessionNotification): boolean {
    const { update, sessionId } = params;
    const session = this.sessions[sessionId];
    switch (update.sessionUpdate) {
      case "plan":
        if (session) session.plan = update.entries;
        return true;
      case "plan_update":
        if (session) {
          const plans = [...(session.plans ?? [])];
          const index = plans.findIndex(plan => plan.planId === update.plan.planId);
          plans[index < 0 ? plans.length : index] = update.plan;
          session.plans = plans;
        }
        return true;
      case "plan_removed":
        if (session) session.plans = session.plans?.filter(plan => plan.planId !== update.planId);
        return true;
      default:
        return false;
    }
  }

  private onAvailableCommandsUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "available_commands_update") {
      return false;
    }

    const session = this.sessions[params.sessionId];

    if (session) {
      session.commands = params.update.availableCommands;
      this.notifySessionUpdate();
    }

    return true;
  }

  private onConfigOptionUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "config_option_update") {
      return false;
    }

    const session = this.sessions[params.sessionId];

    if (session) {
      session.configOptions = params.update.configOptions;
      this.notifySessionUpdate();
    }

    return true;
  }

  private onSessionInfoUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "session_info_update") {
      return false;
    }

    const session = this.sessions[params.sessionId];

    if (session && params.update.title) {
      session.name = params.update.title;
      this.notifySessionUpdate();
    }

    return true;
  }

  private onUsageUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "usage_update") {
      return false;
    }

    const session = this.sessions[params.sessionId];

    if (session) {
      session.usage = params.update;
      this.notifySessionUpdate();
    }

    return true;
  }

  private async onReadTextFile(params: AcpSDK.ReadTextFileRequest): Promise<AcpSDK.ReadTextFileResponse> {
    const lines = await this.workspace.emit.share("neovim:function", "EnvimAcpReadTextFile", [params.path, params.line ?? 1, params.limit ?? -1]);

    if (!Array.isArray(lines)) throw AcpSDK.RequestError.resourceNotFound(`file://${params.path}`);

    return { content: lines.join("\n") };
  }

  private async onWriteTextFile(params: AcpSDK.WriteTextFileRequest): Promise<AcpSDK.WriteTextFileResponse> {
    const error = await this.workspace.emit.share("neovim:function", "EnvimAcpWriteTextFile", [params.path, params.content]);

    if (typeof error === "string") throw AcpSDK.RequestError.internalError(undefined, error);

    return {};
  }

  private async onCreateTerminal(params: AcpSDK.CreateTerminalRequest): Promise<AcpSDK.CreateTerminalResponse> {
    const terminalId = `term_${randomBytes(8).toString("hex")}`;
    const command = params.args?.length ? [params.command, ...params.args] : params.command;
    const env = params.env?.reduce((envs, v) => ({ ...envs, [v.name]: v.value }), {} as Record<string, string>);
    let cwd = params.cwd || undefined;
    if (!cwd && this.sessions[params.sessionId]?.subagent) {
      let child = this.sessions[params.sessionId]?.subagent;
      while (child && !cwd) {
        cwd = child.cwd ?? undefined;
        child = this.sessions[child.parentId]?.subagent;
      }
      cwd ??= this.workspace.cwd || undefined;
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

    const pid = await this.workspace.emit.share("neovim:function", "EnvimAcpTerminalStart", [terminalId, command, opts]) as number | null;

    if (!pid || pid < 0) {
      delete(this.terminal[terminalId]);
      throw AcpSDK.RequestError.internalError(undefined, `Failed to start command: ${Array.isArray(command) ? command.join(" ") : command}`);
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
      await this.workspace.emit.share("neovim:function", "jobstop", [terminal.pid]);
    }

    return {};
  }

  private async onReleaseTerminal(params: AcpSDK.ReleaseTerminalRequest): Promise<AcpSDK.ReleaseTerminalResponse> {
    const { pid } = this.getTerminal(params.terminalId);

    pid && await this.workspace.emit.share("neovim:function", "jobstop", [pid]);
    this.notifyTerminalOutput(params.terminalId);
    delete(this.terminal[params.terminalId]);

    return {};
  }

  private createStream() {
    const { Readable, Writable } = require("stream");

    const nodeReadable = new Readable({ read() {} });
    const nodeWritable = new Writable({
      write: (chunk: any, _encoding: any, callback: any) => {
        this.workspace.emit.share("neovim:function", "EnvimAcpSend", [chunk.toString()]);
        callback();
      }
    });

    const webReadable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        nodeReadable.on("data", (chunk: Uint8Array) => controller.enqueue(new Uint8Array(chunk)));
        nodeReadable.on("end", () => controller.close());
        nodeReadable.on("error", (err: unknown) => controller.error(err));
      }
    });

    const webWritable = new WritableStream<Uint8Array>({
      write: (chunk) => new Promise((resolve, reject) => {
        nodeWritable.write(chunk, "utf8", (err: unknown) => err ? reject(err) : resolve());
      })
    });

    this.stdoutPush = (data: string) => {
      nodeReadable.push(`${data}\n`);
    };

    return AcpSDK.ndJsonStream(webWritable, webReadable);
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
      .onRequest(AcpSDK.methods.client.session.requestPermission, ctx => this.onRequestPermission(ctx.params, ctx.signal))
      .onRequest(AcpSDK.methods.client.elicitation.create, ctx => this.onCreateElicitation(ctx.params, ctx.signal))
      .onNotification(AcpSDK.methods.client.elicitation.complete, ctx => this.onCompleteElicitation(ctx.params))
      .onNotification(AcpSDK.methods.client.session.update, ctx => this.onSessionUpdate(ctx.params));
  }

  private async onRequestPermission(params: AcpSDK.RequestPermissionRequest, signal: AbortSignal): Promise<AcpSDK.RequestPermissionResponse> {
    const requestId = `perm_${randomBytes(16).toString("hex")}`;

    params.toolCall._meta = params.toolCall._meta || {};
    params.toolCall._meta.permissionRequest = { requestId, options: params.options };
    this.processToolUpdate(params.sessionId, params.toolCall);

    return new Promise(resolve => {
      const cancel = () => this.onAcpPermissionResponse(requestId, "");
      this.permission[requestId] = {
        sessionId: params.sessionId,
        resolve: response => {
          signal.removeEventListener("abort", cancel);
          resolve(response);
        }
      };
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
    });
  }

  private async onCreateElicitation(elicitation: AcpSDK.CreateElicitationRequest, signal: AbortSignal): Promise<AcpSDK.CreateElicitationResponse> {
    if (elicitation.mode !== "form" && elicitation.mode !== "url") {
      return { action: "decline" };
    }

    const requestId = `elicit_${randomBytes(16).toString("hex")}`;
    const params = elicitation as IElicitationRequest["params"];
    const request: IElicitationRequest = { requestId, params };

    if ("sessionId" in params) {
      const toolCall = (params.toolCallId && this.tool[this.toolKey(params.sessionId, params.toolCallId)]?.update) || {
        toolCallId: requestId,
        title: params.message,
        kind: "other",
        status: "pending",
        _meta: params.mode === "url" ? { elicitationId: params.elicitationId } : {},
      };

      this.processToolUpdate(params.sessionId, { ...toolCall, _meta: { ...toolCall._meta, elicitationRequest: request } });
    } else {
      this.setState({ ...this.state, elicitation: request });
    }

    signal.addEventListener("abort", () => this.onAcpElicitationResponse(requestId, "cancel"), { once: true });

    return new Promise((resolve) => this.elicitation[requestId] = { request, resolve });
  }

  private onCompleteElicitation(params: AcpSDK.CompleteElicitationNotification) {
    const tool = Object.values(this.tool).find(({ update }) => update._meta?.elicitationId === params.elicitationId);

    if (tool) {
      this.processToolUpdate(tool.sessionId, { ...tool.update, status: "completed" });
    }
  }

  private cancelPendingRequests(sessionId?: string) {
    for (const [requestId, pending] of Object.entries(this.permission)) {
      if (sessionId === undefined || pending.sessionId === sessionId) this.onAcpPermissionResponse(requestId, "");
    }
    for (const [requestId, { request: { params } }] of Object.entries(this.elicitation)) {
      if (sessionId === undefined || ("sessionId" in params && params.sessionId === sessionId)) {
        this.onAcpElicitationResponse(requestId, "cancel");
      }
    }
  }
}
