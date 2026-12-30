import { acpEvents, appEvents, neovimEvents } from "envim/shared/common/events";
import { AcpV1 } from "envim/acp/main/v1";
import { AcpV2 } from "envim/acp/main/v2";
import type { AcpAdapter, AcpHost, AcpOwner } from "envim/acp/main/adapter";
import { AcpInteractions } from "envim/acp/main/interactions";
import { loadRegistry } from "envim/acp/main/registry";
import { AcpSessions } from "envim/acp/main/sessions";
import { acceptsPrompt, initialStatus, nextStatus, type AcpStatusChange } from "envim/acp/main/status";
import { AcpUpdates } from "envim/acp/main/updates";
import { Setting } from "envim/shared/main/setting";
import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { IAcpRegistryAgent, IAcpStatus, IAcpSession } from "envim/shared/common/types/acp";
import { INotification } from "envim/shared/common/types/app";

import { Emit } from "envim/shared/main/emit";
import { appState } from "envim/shared/main/state";
import { browserScopes } from "envim/browser/main/tools/scopes";
import type { McpWorkspace } from "envim/mcp/main/servers";

// The agent of a workspace: it owns the state, starts and stops the process, and signs in.
export class Acp implements AcpOwner {
  state = initialStatus;
  adapter?: AcpAdapter;
  sessions: Record<string, IAcpSession> = Object.create(null);
  tool: Record<string, { sessionId: string; update: AcpSDK.ToolCallUpdate }> = {};
  private readonly updates = new AcpUpdates(this);
  private readonly interactions = new AcpInteractions(this);
  private readonly sessionActions = new AcpSessions(this);
  readonly permission = this.interactions.permission;
  private startGeneration = 0;
  private jobGeneration?: number;
  private stopping?: Promise<void>;
  private endStream?: () => void;
  private stdoutPush?: (data: string) => void;

  constructor(readonly workspace: McpWorkspace) {
    this.workspace.emit.share(neovimEvents.internal.luaLoad, "acp.lua");
    this.workspace.emit.on(acpEvents.request.agentStart, this.onAcpAgentStart);
    this.workspace.emit.on(acpEvents.request.agentStop, this.onAcpAgentStop);
    this.workspace.emit.on(acpEvents.request.authAuthenticate, this.onAcpAuthAuthenticate);
    this.workspace.emit.on(acpEvents.request.authLogout, this.onAcpAuthLogout);
    this.workspace.emit.on(acpEvents.request.elicitationReply, this.interactions.onAcpElicitationReply);
    this.workspace.emit.on(acpEvents.internal.agentExited, this.onAcpAgentExited);
    this.workspace.emit.on(acpEvents.request.followToggle, this.onAcpFollowToggle);
    this.workspace.emit.on(acpEvents.request.permissionReply, this.interactions.onAcpPermissionReply);
    this.workspace.emit.on(acpEvents.request.backgroundCancel, (sessionId, type, id) => this.adapter?.cancelBackground?.(sessionId, type, id));
    this.workspace.emit.on(acpEvents.request.promptCancel, this.onAcpPromptCancel);
    this.workspace.emit.on(acpEvents.request.promptSend, this.onAcpPromptSend);
    this.workspace.emit.on(acpEvents.request.quotaRefresh, () => this.refreshQuota());
    this.workspace.emit.on(acpEvents.request.configSet, this.sessionActions.onAcpConfigSet);
    this.workspace.emit.on(acpEvents.request.sessionCreate, this.onAcpSessionCreate);
    this.workspace.emit.on(acpEvents.request.sessionReply, this.onAcpSessionReply);
    this.workspace.emit.on(acpEvents.request.sessionSwitch, this.onAcpSessionSwitch);
    this.workspace.emit.on(acpEvents.internal.stdoutReceived, this.onAcpStdoutReceived);
    this.workspace.emit.on(acpEvents.internal.terminalExited, data => this.adapter?.terminalExit?.(data));
    this.workspace.emit.on(acpEvents.internal.terminalReceived, data => this.adapter?.terminalOutput?.(data));
    this.workspace.emit.on(acpEvents.request.registryList, () => loadRegistry(this.workspace.emit));
  }

  setState(state: IAcpStatus) {
    this.state = state;
    this.workspace.emit.update(acpEvents.notice.statusChanged, false, this.state);
    this.publishState();
  }

  changeStatus(change: AcpStatusChange) {
    const state = nextStatus(this.state, change);
    if (state !== this.state) this.setState(state);
  }

  private publishState(): void {
    const acp = this.state.status === "disconnected" ? undefined : {
      sessionId: this.state.sessionId,
      sessions: Object.values(this.sessions).filter(session => !session.subagent).map(({ id, name }) => ({ id, name })),
    };
    appState.updateWorkspace(this.workspace.id, ({ acp: _, ...workspace }) => acp ? { ...workspace, acp } : workspace);
  }

  async perform<T>(operation: (adapter: AcpAdapter) => Promise<T>): Promise<T | undefined> {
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
    this.changeStatus({ type: "started", agent });

    let result: unknown;
    try {
      result = await this.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_start", [agent]);
    } catch (err) {
      if (generation !== this.jobGeneration) return;
      this.reportAgentError(err);
      this.onAcpAgentExited(1, generation);
      return;
    }
    if (generation !== this.jobGeneration) return;
    if (result !== "executed") {
      this.onAcpAgentExited(1, generation);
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
      this.changeStatus({ type: "initialized", initialize, protocolVersion: version, authStatus });
      if (this.state.status === "connected") this.listSession();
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
    this.onAcpAgentExited(1, generation);
    this.stopping = this.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_stop", [])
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
      this.changeStatus({ type: "authenticationStarted", agent: selectedAgent });
      const adapter = this.adapter;
      this.perform(adapter => adapter.authenticate(methodId)).then(response => {
        if (adapter !== this.adapter) return;
        this.changeStatus({ type: "authenticationEnded", agent, succeeded: !!response });
        if (response) this.listSession();
      });
    }
  }

  private onAcpAuthLogout = () => {
    if (!this.adapter) return;

    this.perform(adapter => adapter.logout()).then(response => {
      if (response) this.changeStatus({ type: "loggedOut" });
    });
  }

  private onAuthStatus(authStatus: NonNullable<IAcpStatus["authStatus"]>) {
    const { status } = this.state;
    this.changeStatus({ type: "authStatusReceived", authStatus });
    if (status === "authenticating" && this.state.status === "connected") this.listSession();
  }

  private onAcpAgentExited = (code: number, generation?: number) => {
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
    this.updates.clear();
    this.sessionActions.clearConfig();
    this.sessions = Object.create(null);

    this.changeStatus({ type: "exited" });
    this.notifySessionUpdate();
    if (restart) {
      const { auth: _, ...agent } = restart;
      void this.onAcpAgentStart(agent);
    }
  }

  private onAcpFollowToggle = () => {
    this.setState({ ...this.state, follow: this.state.follow === undefined ? "" : undefined });
  }

  private onAcpPromptSend = (sessionId: string, text: string, files: string[] = [], attachments: AcpSDK.ContentBlock[] = [], skill?: string): boolean | Promise<boolean> => {
    // While the agent starts there is no adapter yet, so the status comes first.
    if (!acceptsPrompt(this.state)) return this.refusePrompt("the agent is busy");
    if (!this.adapter) return this.refusePrompt("the agent is not running");

    if (!sessionId) {
      return this.onAcpSessionCreate().then(id => !!id && this.onAcpPromptSend(id, text, files, attachments, skill));
    }

    // v1 follows only the current session, and v2 every loaded one. The answer of any other would be lost.
    const session = this.sessions[sessionId];
    const followed = this.adapter.keepsSessionsAttached ? session?.loaded : sessionId === this.state.sessionId;
    if (!session || session.subagent || !followed) return this.refusePrompt("the session is no longer available");

    this.updates.startMessage(sessionId);

    const { image, embeddedContext } = this.state.initialize?.agentCapabilities?.promptCapabilities || {};
    const prompt: AcpSDK.ContentBlock[] = [
      ...(skill ? [{ type: "skill", name: skill } as unknown as AcpSDK.ContentBlock] : []),
      ...(text ? [{ type: "text" as "text", text }] : []),
      ...files.map(file => ({ type: "resource_link" as "resource_link", uri: `file://${file}`, name: file.split("/").pop() || file })),
      ...attachments.filter(attachment => attachment.type === "image" ? image : embeddedContext),
    ];

    void this.adapter.prompt(sessionId, prompt);
    return true;
  }

  // Without the session, because a notification of one that is gone is dropped.
  private refusePrompt(reason: string) {
    this.notify("error", `Message was not sent: ${reason}`);
    return false;
  }

  private onAcpSessionCreate = () => this.sessionActions.onAcpSessionCreate();

  private onAcpSessionSwitch = (sessionId: string) => this.sessionActions.onAcpSessionSwitch(sessionId);

  private updateSession(sessionId: string, values: { title?: string; fork?: boolean; archived?: boolean }) {
    return this.sessionActions.updateSession(sessionId, values);
  }

  private onSessionUpdate(params: AcpSDK.SessionNotification) {
    this.updates.onSessionUpdate(params);
  }

  processToolUpdate(sessionId: string, toolCall: AcpSDK.ToolCallUpdate) {
    this.updates.processToolUpdate(sessionId, toolCall);
  }

  startMessage(sessionId: string) {
    this.updates.startMessage(sessionId);
  }

  rootSessionId(sessionId: string) {
    return this.sessionActions.rootSessionId(sessionId);
  }

  cancelPendingRequests(sessionId?: string) {
    this.interactions.cancelPendingRequests(sessionId);
  }

  private onRequestPermission(params: AcpSDK.RequestPermissionRequest, signal: AbortSignal) {
    return this.interactions.onRequestPermission(params, signal);
  }

  private onAcpSessionReply = (sessionId: string, action?: string, values?: { title?: string; fork?: boolean; archived?: boolean }) => {
    if (action === "save") void this.updateSession(sessionId, values ?? {});
    if (action === "close") void this.sessionActions.closeSession(sessionId);
    if (action === "delete") void this.sessionActions.deleteSession(sessionId);
  }

  private listSession() {
    this.adapter?.listSessions();
    this.sessionActions.loadSessionOptions();
    void this.refreshQuota();
  }

  async refreshQuota() {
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
    this.updates.addMessage({ sessionId, update: {
      sessionUpdate: "notice", severity: "error", title: "Usage limit reached",
      description: [pool?.label ?? poolId, meter?.label ?? meterId].filter(Boolean).join(" · ") || null,
      _meta: meter?.resetsAt ? { resetsAt: meter.resetsAt } : null,
    } });
  }

  private onAcpPromptCancel = (sessionId: string): boolean => {
    const child = this.sessions[sessionId]?.subagent;
    if (child ? !child.capabilities?.cancel || this.adapter?.attachmentMode?.(this.rootSessionId(sessionId)) : sessionId !== this.state.sessionId) return false;
    if (!this.adapter) return false;
    this.adapter.cancelPrompt(sessionId);
    return true;
  };

  private onAcpStdoutReceived = (data: string) => {
    this.adapter?.observeFrame?.(data);
    this.stdoutPush?.(data);
  };

  notify(kind: INotification["kind"], detail: string, sessionId?: string, request?: INotification["childRequest"]) {
    const root = sessionId ? this.sessions[this.rootSessionId(sessionId)] : undefined;
    if (sessionId && !root) return;

    const child = request && sessionId && this.sessions[sessionId]?.subagent ? this.sessions[sessionId] : undefined;
    const childInfo = child && { childSessionId: child.id, childName: child.name || "Agent", childRequest: request };
    Emit.send(appEvents.notice.notificationAdded, this.workspace.id, { source: "agent", sessionId: root?.id, name: root?.name ?? this.state.agent?.name ?? "Agent", kind, detail, ...childInfo } satisfies INotification);
  }

  // The request of a subagent is answered: its notification can go. The parent may be removed already, then its id is the one that is left.
  notifyResolved(sessionId: string) {
    if (!this.sessions[sessionId]?.subagent) return;

    Emit.send(appEvents.notice.notificationResolved, this.workspace.id, this.rootSessionId(sessionId) || sessionId, sessionId);
  }

  notifySessionUpdate(): void {
    this.workspace.emit.update(acpEvents.notice.sessionUpdated, false, this.state.sessionId, Object.values(this.sessions));
    this.publishState();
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
        await this.workspace.emit.share(neovimEvents.internal.luaCall, "envim_acp_send", [decoder.decode(chunk)]);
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
    // Without an adapter there is no connection whose status could change.
    if (this.adapter) this.changeStatus({ type: "failed", error: err, attached: this.adapter.keepsSessionsAttached });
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
      changeStatus: change => { if (active()) this.changeStatus(change); },
      notify: (kind, detail, sessionId) => { if (active()) this.notify(kind, detail, sessionId); },
      reportError: error => { if (active()) this.reportAgentError(error); },
      notifySessionUpdate: () => { if (active()) this.notifySessionUpdate(); },
      resetChildActivity: (id, cancel) => { if (active()) this.sessionActions.resetChildActivity(id, cancel); },
      cancelPendingRequests: id => { if (active()) this.cancelPendingRequests(id); },
      addMessage: message => { if (active()) this.updates.addMessage(message); },
      onSessionUpdate: update => { if (active()) this.onSessionUpdate(update); },
      processToolUpdate: (id, update) => { if (active()) this.processToolUpdate(id, update); },
      onRequestPermission: async (params, signal) => active() ? this.onRequestPermission(params, signal) : { outcome: { outcome: "cancelled" } },
      onCreateElicitation: async (params, signal) => active() ? this.interactions.onCreateElicitation(params, signal) : { action: "cancel" },
      onCompleteElicitation: params => { if (active()) this.interactions.onCompleteElicitation(params); },
      onAuthStatus: status => { if (active()) this.onAuthStatus(status); },
      onQuotaStatus: status => { if (active()) this.onQuotaStatus(status); },
      onTurnEnd: (id, stopReason) => { if (active()) this.notify("done", stopReason === "end_turn" ? "" : stopReason, id); },
    };
    adapter = version === 1 ? new AcpV1(host) : new AcpV2(host);
    return adapter;
  }
}
