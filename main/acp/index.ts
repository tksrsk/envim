import { randomBytes } from "crypto";
import { AcpV1 } from "./v1";
import { AcpV2 } from "./v2";
import { newSession, toolKey, type AcpAdapter, type AcpHost } from "./adapter";
import { Setting } from "main/setting";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { IAcpRegistryAgent, IPermissionRequest, IElicitationRequest, IAcpStatus, IAcpSession, INotification } from "common/interface";

import { Emit } from "main/emit";
import { appState } from "main/state";
import { browserScopes } from "main/browser/mcp/scopes";
import { Workspace } from "main/envim/workspace";

const ACP_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

export class Acp {

  private state: IAcpStatus = { status: "disconnected" };
  private adapter?: AcpAdapter;
  private startGeneration = 0;
  private jobGeneration?: number;
  private stopping?: Promise<void>;
  private endStream?: () => void;
  private sessions: Record<string, IAcpSession> = Object.create(null);
  private tool: Record<string, { sessionId: string; update: AcpSDK.ToolCallUpdate }> = {};
  private permission: Record<string, { sessionId: string; resolve: (response: AcpSDK.RequestPermissionResponse) => void }> = {};
  private elicitation: { [key: string]: { request: IElicitationRequest, resolve: (response: AcpSDK.CreateElicitationResponse) => void } } = {};
  private readonly lastMessageIds = new Map<string, { kind: string; id: string }>();
  private readonly sessionConfig = new Map<string, string | boolean>();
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
    this.workspace.emit.on("acp:background:cancel", (sessionId, type, id) => this.adapter?.cancelBackground?.(sessionId, type, id));
    this.workspace.emit.on("acp:prompt:cancel", this.onAcpPromptCancel);
    this.workspace.emit.on("acp:prompt:send", this.onAcpPromptSend);
    this.workspace.emit.on("acp:quota:refresh", () => this.refreshQuota());
    this.workspace.emit.on("acp:session:config", this.onAcpSessionConfig);
    this.workspace.emit.on("acp:session:create", this.onAcpSessionCreate);
    this.workspace.emit.on("acp:session:action", this.onAcpSessionAction);
    this.workspace.emit.on("acp:session:switch", this.onAcpSessionSwitch);
    this.workspace.emit.on("acp:stdout", this.onAcpStdout);
    this.workspace.emit.on("acp:terminal:exit", data => this.adapter?.terminalExit?.(data));
    this.workspace.emit.on("acp:terminal:output", data => this.adapter?.terminalOutput?.(data));
    this.workspace.emit.on("acp:registry", () => this.loadRegistry());
  }

  private setState(state: IAcpStatus) {
    this.state = state;
    this.workspace.emit.update("acp:status:changed", false, this.state);
    this.publishState();
  }

  private publishState(): void {
    const acp = this.state.status === "disconnected" ? undefined : {
      sessionId: this.state.sessionId,
      sessions: Object.values(this.sessions).filter(session => !session.subagent).map(({ id, name }) => ({ id, name })),
    };
    appState.updateWorkspace(this.workspace.id, ({ acp: _, ...workspace }) => acp ? { ...workspace, acp } : workspace);
  }

  private async loadRegistry(): Promise<IAcpRegistryAgent[] | undefined> {
    const response = await fetch(ACP_REGISTRY_URL);
    if (!response.ok) return;

    const support = await this.workspace.emit.share("neovim:lua", "envim_acp_binary_support", []) as {
      npx?: boolean;
      uvx?: boolean;
      platform?: string;
      tar?: boolean;
      unzip?: boolean;
    };
    return (await response.json() as { agents: IAcpRegistryAgent[] }).agents
      .flatMap(agent => {
        if (!agent.name || !agent.distribution) return [];

        const { npx, uvx, binary: binaries } = agent.distribution;
        const binary = support.platform ? binaries?.[support.platform] : undefined;
        const extension = binary?.archive.replace(/[?#].*$/, "").replace(/\.(?:tar\.[a-z0-9]+|tgz)$/i, ".tar").match(/\.([a-z0-9]+)$/i)?.pop()?.toLowerCase();
        const format = extension === "tar" || extension === "zip" ? extension : "binary";

        if (support.npx && npx) {
          return [{
            ...agent,
            package: {
              command: ["npx", "--yes", npx.package, ...(npx.args || [])],
              ...(npx.env ? { env: npx.env } : {})
            }
          }];
        } else if (support.uvx && uvx) {
          return [{
            ...agent,
            package: {
              command: ["uvx", uvx.package, ...(uvx.args || [])],
              ...(uvx.env ? { env: uvx.env } : {})
            }
          }];
        } else if (binary && (format === "binary" || (format === "tar" && support.tar) || (format === "zip" && support.unzip))) {
          return [{
            ...agent,
            package: {
              command: [binary.cmd, ...(binary.args || [])],
              ...(binary.env ? { env: binary.env } : {}),
              archive: binary.archive
            }
          }];
        }

        return [];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private onSessionUpdate(params: AcpSDK.SessionNotification): void {
    const { sessionId, update } = params;
    const session = this.sessions[sessionId];
    const isSubagentEvent = update.sessionUpdate === "subagent_update"
      || update.sessionUpdate === "session_message" || update.sessionUpdate === "session_message_chunk";
    if (!sessionId || (!(this.adapter?.keepsSessionsAttached && session?.loaded) && sessionId !== this.state.sessionId && !session?.subagent && !(isSubagentEvent && session?.loaded))) return;

    if (update.sessionUpdate === "subagent_update") {
      const { sessionUpdate: _, ...patch } = update;
      const child = this.sessions[patch.sessionId];
      if (patch.sessionId === sessionId || (child && child.subagent?.parentId !== sessionId)) return;
      const attaching = this.adapter?.attachmentMode?.(this.rootSessionId(sessionId));
      const subagent = { ...child?.subagent, ...patch, parentId: sessionId };
      if (attaching === "load") {
        subagent.state = undefined;
        subagent.capabilities = undefined;
      }
      this.sessions[patch.sessionId] = { ...child ?? newSession(patch.sessionId, "", { loaded: true }), name: subagent.title || patch.sessionId, subagent };
      if (subagent.state?.state !== child?.subagent?.state?.state) this.lastMessageIds.delete(patch.sessionId);
      if (!this.adapter?.keepsSessionsAttached && subagent.state?.state === "idle" && subagent.state.stopReason === "cancelled") {
        this.cancelPendingRequests(patch.sessionId);
      }
      this.notifySessionUpdate();
      if (!child) this.addMessage(params);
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

  private processToolUpdate(sessionId: string, toolCall: AcpSDK.ToolCallUpdate) {
    const key = toolKey(sessionId, toolCall.toolCallId);
    const prev = this.tool[key]?.update || { _meta: {} };

    const meta = this.adapter?.hasToolSnapshot?.(sessionId, toolCall.toolCallId)
      ? { ...toolCall._meta }
      : { ...prev._meta, ...toolCall._meta };
    toolCall = { ...prev, ...toolCall, _meta: meta }
    toolCall = this.adapter?.decorateTool?.(toolCall) ?? toolCall;

    this.tool[key] = { sessionId, update: toolCall };

    if (sessionId === this.state.sessionId) this.followToolCall(toolCall);

    this.addMessage({
      sessionId,
      update: { sessionUpdate: "tool_call_update", ...toolCall }
    });

    if (!this.adapter?.keepsSessionsAttached && (toolCall.status === "completed" || toolCall.status === "failed")) {
      delete this.tool[key];
    }
  }

  private followToolCall(toolCall: AcpSDK.ToolCallUpdate) {
    const location = toolCall.locations?.[0];
    const uri = location && `file://${location.path}#L${location.line}`;

    if (this.state.follow === undefined || !uri || uri === this.state.follow || ["completed", "failed"].includes(toolCall.status || "")) return;

    this.state.follow = uri;
    this.workspace.emit.share("neovim:lua", "envim_follow_file", [uri]);
  }

  private onToolCallUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "tool_call" && params.update.sessionUpdate !== "tool_call_update") {
      return false;
    }

    this.processToolUpdate(params.sessionId, params.update);

    return true;
  }

  private async perform<T>(operation: (adapter: AcpAdapter) => Promise<T>): Promise<T | undefined> {
    const adapter = this.adapter;
    if (!adapter) return;
    try {
      const result = await operation(adapter);
      if (adapter === this.adapter) return result;
    } catch (err) {
      if (adapter === this.adapter) this.reportAgentError(err);
    }
    return undefined;
  }

  private onAcpAgentStart = (agent: IAcpRegistryAgent) => {
    const protocol = Setting.get()?.acp?.protocol;
    return this.startAgent(agent, protocol === "v2-preview" ? 2 : 1);
  };

  private async startAgent(agent: IAcpRegistryAgent, version: 1 | 2) {
    if (this.stopping) await this.stopping;
    if (this.jobGeneration !== undefined) return;

    const generation = ++this.startGeneration;
    this.jobGeneration = generation;
    this.setState({ status: agent.auth ? "authenticating" : "connecting", agent });

    let result: unknown;
    try {
      result = await this.workspace.emit.share("neovim:lua", "envim_acp_start", [agent]);
    } catch (err) {
      if (generation !== this.jobGeneration) return;
      this.reportAgentError(err);
      this.onAcpExited(1, generation);
      return;
    }
    if (generation !== this.jobGeneration) return;
    if (result !== "executed") {
      this.onAcpExited(1, generation);
      return;
    }
    if (agent.auth) return;

    void this.initializeAgent(agent, version, generation);
  }

  private async initializeAgent(agent: IAcpRegistryAgent, version: 1 | 2, generation: number) {
    const adapter = this.createAdapter(version);
    this.adapter = adapter;
    try {
      const initialize = await adapter.initialize(this.createStream());
      if (generation !== this.jobGeneration || this.adapter !== adapter) return;
      if (initialize === "fallback") {
        await this.fallbackToV1(agent, generation);
        return;
      }
      const authStatus = await adapter.authStatus?.();
      if (generation !== this.jobGeneration || this.adapter !== adapter) return;
      const authRequired = authStatus?.state === "unauthenticated" && !!initialize.authMethods?.length;
      this.setState({ ...this.state, initialize, protocolVersion: version, authStatus, status: authRequired ? "authenticating" : "connected" });
      if (!authRequired) this.listSession();
    } catch (err) {
      if (generation !== this.jobGeneration) return;
      this.notify("error", err instanceof Error ? err.message : String(err));
      await this.stopAgent();
    }
  }

  private async fallbackToV1(agent: IAcpRegistryAgent, generation: number) {
    if (generation !== this.jobGeneration) return;
    await this.stopAgent();
    if (generation === this.startGeneration && this.jobGeneration === undefined) await this.startAgent(agent, 1);
  }

  private onAcpAgentStop = () => this.stopAgent();

  private stopAgent() {
    if (this.stopping) return this.stopping;
    const generation = this.jobGeneration;
    this.onAcpExited(1, generation);
    this.stopping = this.workspace.emit.share("neovim:lua", "envim_acp_stop", [])
      .then(() => undefined, err => this.reportAgentError(err))
      .finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  private onAcpAuthAuthenticate = (methodId: string, _?: string, env?: { [key: string]: string }) => {
    if (!this.adapter) return;

    const agent = this.state.agent!;
    const selectedAgent = { ...agent, auth: this.state.initialize?.authMethods?.find(method => method.id === methodId) };
    const type = (selectedAgent.auth as { type?: string } | undefined)?.type;

    if (type === "env_var") {
      if (!env) return;

      const restarted = { ...agent, package: { ...agent.package, env: { ...agent.package.env, ...env } } };
      void this.stopAgent().then(() => this.onAcpAgentStart(restarted));
    } else if (type === "terminal") {
      void this.stopAgent().then(() => {
        this.onAcpAgentStart(selectedAgent);
      });
    } else {
      this.setState({ ...this.state, agent: selectedAgent });
      const adapter = this.adapter;
      this.perform(adapter => adapter.authenticate(methodId)).then(response => {
        if (adapter !== this.adapter) return;
        this.setState({ ...this.state, agent, status: response ? "connected" : "authenticating" });
        if (response) this.listSession();
      });
    }
  }

  private onAcpAuthLogout = () => {
    if (!this.adapter) return;

    this.perform(adapter => adapter.logout()).then(response => {
      if (response) this.setState({ ...this.state, status: "authenticating" });
    });
  }

  private onAuthStatus(authStatus: NonNullable<IAcpStatus["authStatus"]>) {
    if (!this.state.initialize) return;
    const required = authStatus.state === "unauthenticated" && !!this.state.initialize.authMethods?.length;
    const resumed = ["authenticated", "not_required"].includes(authStatus.state) && this.state.status === "authenticating" && !this.state.agent?.auth;
    this.setState({ ...this.state, authStatus, status: required ? "authenticating" : resumed ? "connected" : this.state.status });
    if (resumed) this.listSession();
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

  private onAcpExited = (code: number, generation?: number) => {
    if (generation !== undefined && generation !== this.jobGeneration) return;
    const restart = (this.state.agent?.auth as { type?: string } | undefined)?.type === "terminal" && code === 0
      ? this.state.agent
      : undefined;

    this.jobGeneration = undefined;
    this.endStream?.();
    const adapter = this.adapter;
    this.adapter = undefined;
    adapter?.dispose();
    browserScopes.release(this.workspace.id);
    this.endStream = undefined;
    this.stdoutPush = undefined;
    this.cancelPendingRequests();
    this.tool = {};
    this.lastMessageIds.clear();
    this.sessionConfig.clear();
    this.sessions = Object.create(null);

    this.setState({ status: "disconnected" });
    this.notifySessionUpdate();
    if (restart) {
      const { auth: _, ...agent } = restart;
      void this.onAcpAgentStart(agent);
    }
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

  private onAcpPromptSend = (sessionId: string, text: string, files: string[] = [], attachments: AcpSDK.ContentBlock[] = [], skill?: string) => {
    this.lastMessageIds.delete(sessionId);

    if (!sessionId) {
      void this.onAcpSessionCreate().then(id => { if (id) this.onAcpPromptSend(id, text, files, attachments, skill); });
      return;
    }

    if (!this.adapter || !this.sessions[sessionId] || this.sessions[sessionId].subagent) return;

    const { image, embeddedContext } = this.state.initialize?.agentCapabilities?.promptCapabilities || {};
    const prompt: AcpSDK.ContentBlock[] = [
      ...(skill ? [{ type: "skill", name: skill } as unknown as AcpSDK.ContentBlock] : []),
      ...(text ? [{ type: "text" as "text", text }] : []),
      ...files.map(file => ({ type: "resource_link" as "resource_link", uri: `file://${file}`, name: file.split("/").pop() || file })),
      ...attachments.filter(attachment => attachment.type === "image" ? image : embeddedContext),
    ];

    void this.adapter?.prompt(sessionId, prompt);
  }

  private onAcpSessionConfig = (configId: string, value: string | boolean) => {
    if (!this.adapter) return;
    if (!this.state.sessionId) {
      this.sessionConfig.set(configId, value);
      this.setState({ ...this.state, sessionOptions: this.state.sessionOptions?.map(option =>
        option.id === configId ? { ...option, currentValue: value } as AcpSDK.SessionConfigOption : option) });
      return;
    }

    const sessionId = this.state.sessionId;
    this.perform(adapter => adapter.setConfig(sessionId, configId, value)).then(response => {
      if (!response) return;

      const session = this.sessions[sessionId];
      if (session) {
        session.configOptions = response.configOptions;
        this.notifySessionUpdate();
      }
    });
  }

  private onAcpSessionCreate = async () => {
    if (!this.adapter) return;

    const configOptions = [...this.sessionConfig].map(([configId, value]) => ({ configId, value }));
    return this.perform(adapter => adapter.createSession(configOptions)).then(response => {
      if (!response) return;

      const session = newSession(response.sessionId, `Session ${new Date().toLocaleTimeString()}`, {
        loaded: true, activity: response.activity, cwd: this.workspace.cwd,
        configOptions: response.configOptions || [], commands: response.commands ?? [],
      });

      this.sessions[session.id] = session;
      this.setState({ ...this.state, status: "connected", sessionId: session.id });
      this.notifySessionUpdate();
      void this.refreshQuota();
      return session.id;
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

  private removeSession(sessionId: string) {
    this.adapter?.forgetSession?.(sessionId);
    browserScopes.release(this.workspace.id, sessionId);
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

  private onAcpSessionAction = (sessionId: string, action?: string, values?: { title?: string; fork?: boolean; archived?: boolean }) => {
    if (action === "save") void this.updateSession(sessionId, values ?? {});
    if (action === "close") void this.closeSession(sessionId);
    if (action === "delete") void this.deleteSession(sessionId);
  }

  private async updateSession(sessionId: string, { title, fork, archived }: { title?: string; fork?: boolean; archived?: boolean }) {
    const session = this.sessions[sessionId];
    if (!session || session.subagent) return;

    title = title?.trim();
    if (fork) {
      const forkId = await this.forkSession(sessionId);
      if (!forkId || (title && !await this.renameSession(forkId, title))) return;
    } else if (title && title !== session.name && !await this.renameSession(sessionId, title)) {
      return;
    }
    if (archived !== undefined && archived !== !!session.archived) await this.archiveSession(sessionId, archived);
  }

  private deleteSession(sessionId: string) {
    if (this.sessions[sessionId]?.subagent) return;

    return this.perform(adapter => adapter.deleteSession(sessionId)).then(response => {
      if (!response) return;
      this.removeSession(sessionId);
      if (this.state.sessionId === sessionId || !this.adapter?.keepsSessionsAttached) {
        this.setState({ ...this.state, status: "connected", ...(this.state.sessionId === sessionId ? { sessionId: undefined } : {}) });
      }
      this.notifySessionUpdate();
    });
  }

  private async forkSession(sessionId: string) {
    if (!this.adapter || this.state.status === "processing" || !this.sessions[sessionId] || this.sessions[sessionId].subagent) return;

    return this.perform(adapter => adapter.forkSession(sessionId)).then(async response => {
      if (!response) return;

      const session = newSession(response.sessionId, `Fork of ${this.sessions[sessionId]?.name ?? sessionId}`, {
        cwd: this.sessions[sessionId]?.cwd, configOptions: response.configOptions || [],
      });

      this.sessions[session.id] = session;
      this.setState({ ...this.state, status: "connected" });
      this.notifySessionUpdate();
      await this.onAcpSessionSwitch(session.id);
      return session.id;
    });
  }

  private renameSession(sessionId: string, title: string) {
    return this.perform(adapter => adapter.setTitle(sessionId, title)).then(response => {
      const session = this.sessions[sessionId];
      if (!response || !session) return false;
      session.name = response.title;
      this.notifySessionUpdate();
      return true;
    });
  }

  private archiveSession(sessionId: string, archived: boolean) {
    return this.perform(adapter => adapter.archiveSession(sessionId, archived)).then(response => {
      const session = this.sessions[sessionId];
      if (!response || !session) return false;
      session.archived = archived;
      if (archived) this.detachSession(session);
      this.notifySessionUpdate();
      return true;
    });
  }

  private closeSession(sessionId: string) {
    return this.perform(adapter => adapter.closeSession(sessionId)).then(response => {
      const session = this.sessions[sessionId];
      if (!response || !session) return;
      this.detachSession(session);
      this.notifySessionUpdate();
    });
  }

  private detachSession(session: IAcpSession) {
    session.loaded = false;
    session.activity = undefined;
    session.background = [];
    this.adapter?.forgetSession?.(session.id);
    browserScopes.release(this.workspace.id, session.id);
    this.cancelPendingRequests(session.id);
    if (this.state.sessionId === session.id) this.setState({ ...this.state, status: "connected", sessionId: undefined });
  }

  private loadSessionOptions() {
    if (!this.state.initialize?.agentCapabilities?.sessionCapabilities?.options) return;

    this.sessionConfig.clear();
    this.perform(adapter => adapter.sessionOptions()).then(sessionOptions => {
      if (sessionOptions) this.setState({ ...this.state, sessionOptions });
    });
  }

  private onAcpSessionSwitch = async (sessionId: string) => {
    const session = this.sessions[sessionId];
    if (!session || session.subagent || (session.archived && !await this.archiveSession(sessionId, false))) return;
    await this.perform(adapter => adapter.switchSession(session));
    void this.refreshQuota();
  };

  listSession() {
    this.adapter?.listSessions();
    this.loadSessionOptions();
    void this.refreshQuota();
  }

  private async refreshQuota() {
    const adapter = this.adapter;
    const status = await adapter?.quotaStatus().catch(() => undefined);
    if (status && adapter === this.adapter) this.onQuotaStatus(status);
  }

  private onQuotaStatus({ pools }: AcpSDK.QuotaStatusResponse) {
    this.setState({ ...this.state, quota: { pools, updatedAt: Date.now() } });
  }

  private async reportQuotaExceeded(sessionId: string, { poolId, meterId }: { poolId?: string | null; meterId?: string | null } = {}) {
    await this.refreshQuota();
    const pool = this.state.quota?.pools.find(pool => pool.poolId === poolId);
    const meter = pool?.meters.find(meter => meter.meterId === meterId);
    this.addMessage({ sessionId, update: {
      sessionUpdate: "notice", severity: "error", title: "Usage limit reached",
      description: [pool?.label ?? poolId, meter?.label ?? meterId].filter(Boolean).join(" · ") || null,
      _meta: meter?.resetsAt ? { resetsAt: meter.resetsAt } : null,
    } });
  }

  private onAcpPromptCancel = (sessionId: string) => {
    const child = this.sessions[sessionId]?.subagent;
    if (child ? !child.capabilities?.cancel || this.adapter?.attachmentMode?.(this.rootSessionId(sessionId)) : sessionId !== this.state.sessionId) return;
    this.adapter?.cancelPrompt(sessionId);
  };

  private onAcpStdout = (data: string) => {
    this.adapter?.observeFrame?.(data);
    this.stdoutPush?.(data);
  };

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

  notify(kind: INotification["kind"], detail: string, sessionId?: string) {
    const root = sessionId ? this.sessions[this.rootSessionId(sessionId)] : undefined;
    if (sessionId && !root) return;

    Emit.send("app:notification", this.workspace.id, { source: "agent", sessionId: root?.id, name: root?.name ?? this.state.agent?.name ?? "Agent", kind, detail } satisfies INotification);
  }

  private notifySessionUpdate(): void {
    this.workspace.emit.update("acp:session:update", false, this.state.sessionId, Object.values(this.sessions));
    this.publishState();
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

  private createStream() {
    const generation = this.jobGeneration;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let input: ReadableStreamDefaultController<Uint8Array> | undefined;
    const readable = new ReadableStream<Uint8Array>({
      start: controller => { input = controller; },
      cancel: () => { input = undefined; },
    });
    const writable = new WritableStream<Uint8Array>({
      write: async chunk => {
        if (generation !== this.jobGeneration) throw new Error("ACP connection closed");
        await this.workspace.emit.share("neovim:lua", "envim_acp_send", [decoder.decode(chunk)]);
      },
    });
    this.stdoutPush = data => input?.enqueue(encoder.encode(`${data}\n`));
    this.endStream = () => {
      input?.close();
      input = undefined;
    };
    return AcpSDK.ndJsonStream(writable, readable);
  }

  private reportAgentError(err: unknown) {
    const authRequired = this.state.initialize?.authMethods?.length && err instanceof AcpSDK.RequestError && err.code === -32000;
    if (this.adapter && (authRequired || !this.adapter.keepsSessionsAttached)) {
      this.setState({ ...this.state, status: authRequired || this.state.agent?.auth ? "authenticating" : "connected" });
    }
    if (err instanceof AcpSDK.RequestError && err.code === -32003 && this.state.sessionId) {
      void this.reportQuotaExceeded(this.state.sessionId, err.data as Parameters<typeof this.reportQuotaExceeded>[1]);
    }
    this.notify("error", err instanceof Error ? err.message : String(err));
  }

  private createAdapter(version: 1 | 2): AcpAdapter {
    let adapter: AcpAdapter;
    const active = () => this.adapter === adapter;
    const host: AcpHost = {
      workspace: this.workspace,
      getState: () => this.state,
      getSessions: () => this.sessions,
      getTools: () => this.tool,
      clearTools: () => { if (active()) this.tool = {}; },
      setState: state => { if (active()) this.setState(state); },
      notify: (kind, detail, sessionId) => { if (active()) this.notify(kind, detail, sessionId); },
      reportError: error => { if (active()) this.reportAgentError(error); },
      notifySessionUpdate: () => { if (active()) this.notifySessionUpdate(); },
      resetChildActivity: (id, cancel) => { if (active()) this.resetChildActivity(id, cancel); },
      cancelPendingRequests: id => { if (active()) this.cancelPendingRequests(id); },
      addMessage: message => { if (active()) this.addMessage(message); },
      onSessionUpdate: update => { if (active()) this.onSessionUpdate(update); },
      processToolUpdate: (id, update) => { if (active()) this.processToolUpdate(id, update); },
      onRequestPermission: async (params, signal) => active() ? this.onRequestPermission(params, signal) : { outcome: { outcome: "cancelled" } },
      onCreateElicitation: async (params, signal) => active() ? this.onCreateElicitation(params, signal) : { action: "cancel" },
      onCompleteElicitation: params => { if (active()) this.onCompleteElicitation(params); },
      onAuthStatus: status => { if (active()) this.onAuthStatus(status); },
      onQuotaStatus: status => { if (active()) this.onQuotaStatus(status); },
      onTurnEnd: (id, stopReason) => { if (active()) this.notify("done", stopReason === "end_turn" ? "" : stopReason, id); },
    };
    adapter = version === 1 ? new AcpV1(host) : new AcpV2(host);
    return adapter;
  }

  private async onRequestPermission(params: AcpSDK.RequestPermissionRequest, signal: AbortSignal): Promise<AcpSDK.RequestPermissionResponse> {
    const requestId = `perm_${randomBytes(16).toString("hex")}`;

    params.toolCall._meta = params.toolCall._meta || {};
    params.toolCall._meta.permissionRequest = { requestId, options: params.options };
    this.processToolUpdate(params.sessionId, params.toolCall);
    this.notify("waiting", params.toolCall.title ?? "", params.sessionId);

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
      const toolCall = (params.toolCallId && this.tool[toolKey(params.sessionId, params.toolCallId)]?.update) || {
        toolCallId: requestId,
        title: params.message,
        kind: "other",
        status: "pending",
        _meta: params.mode === "url" ? { elicitationId: params.elicitationId } : {},
      };

      this.processToolUpdate(params.sessionId, { ...toolCall, _meta: { ...toolCall._meta, elicitationRequest: request } });
      this.notify("waiting", params.message, params.sessionId);
    } else {
      this.setState({ ...this.state, elicitation: request });
    }

    return new Promise(resolve => {
      const cancel = () => this.onAcpElicitationResponse(requestId, "cancel");
      this.elicitation[requestId] = { request, resolve: response => {
        signal.removeEventListener("abort", cancel);
        resolve(response);
      } };
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
    });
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
