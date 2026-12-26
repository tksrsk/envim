import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IAcpSession } from "envim/shared/common/types/acp";
import { browserScopes } from "envim/browser/main/tools/scopes";
import { newSession, type AcpOwner } from "envim/acp/main/adapter";

// What the user does with the sessions of the agent.
export class AcpSessions {
  // Options chosen before the first session exists.
  private readonly sessionConfig = new Map<string, string | boolean>();

  constructor(private readonly owner: AcpOwner) {}

  clearConfig() {
    this.sessionConfig.clear();
  }

  onAcpConfigSet = (configId: string, value: string | boolean) => {
    if (!this.owner.adapter) return;
    if (!this.owner.state.sessionId) {
      this.sessionConfig.set(configId, value);
      this.owner.setState({ ...this.owner.state, sessionOptions: this.owner.state.sessionOptions?.map(option =>
        option.id === configId ? { ...option, currentValue: value } as AcpSDK.SessionConfigOption : option) });
      return;
    }

    const sessionId = this.owner.state.sessionId;
    this.owner.perform(adapter => adapter.setConfig(sessionId, configId, value)).then(response => {
      if (!response) return;

      const session = this.owner.sessions[sessionId];
      if (session) {
        session.configOptions = response.configOptions;
        this.owner.notifySessionUpdate();
      }
    });
  }

  onAcpSessionCreate = async () => {
    if (!this.owner.adapter) return;

    const configOptions = [...this.sessionConfig].map(([configId, value]) => ({ configId, value }));
    return this.owner.perform(adapter => adapter.createSession(configOptions)).then(response => {
      if (!response) return;

      const session = newSession(response.sessionId, `Session ${new Date().toLocaleTimeString()}`, {
        loaded: true, activity: response.activity, cwd: this.owner.workspace.cwd,
        configOptions: response.configOptions || [], commands: response.commands ?? [],
      });

      this.owner.sessions[session.id] = session;
      this.owner.changeStatus({ type: "sessionCreated", sessionId: session.id });
      this.owner.notifySessionUpdate();
      void this.owner.refreshQuota();
      return session.id;
    });
  }

  onAcpSessionSwitch = async (sessionId: string) => {
    const session = this.owner.sessions[sessionId];
    if (!session || session.subagent || (session.archived && !await this.archiveSession(sessionId, false))) return;
    await this.owner.perform(adapter => adapter.switchSession(session));
    void this.owner.refreshQuota();
  };

  rootSessionId(sessionId: string): string {
    let parentId = this.owner.sessions[sessionId]?.subagent?.parentId;
    while (parentId) {
      sessionId = parentId;
      parentId = this.owner.sessions[sessionId]?.subagent?.parentId;
    }
    return sessionId;
  }

  resetChildActivity(rootId: string, cancelRequests = false) {
    for (const session of Object.values(this.owner.sessions)) {
      if (!session.subagent || this.rootSessionId(session.id) !== rootId) continue;
      session.subagent = { ...session.subagent, state: undefined, capabilities: undefined };
      session.configOptions = [];
      if (cancelRequests) this.owner.cancelPendingRequests(session.id);
    }
    this.owner.notifySessionUpdate();
  }

  private removeSession(sessionId: string) {
    this.owner.adapter?.forgetSession?.(sessionId);
    browserScopes.release(this.owner.workspace.id, sessionId);
    this.owner.cancelPendingRequests(sessionId);
    this.owner.startMessage(sessionId);
    for (const [key, tool] of Object.entries(this.owner.tool)) {
      if (tool.sessionId === sessionId) delete this.owner.tool[key];
    }
    delete this.owner.sessions[sessionId];
    for (const session of Object.values(this.owner.sessions)) {
      if (session.subagent?.parentId === sessionId) this.removeSession(session.id);
    }
  }

  async updateSession(sessionId: string, { title, fork, archived }: { title?: string; fork?: boolean; archived?: boolean }) {
    const session = this.owner.sessions[sessionId];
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

  deleteSession(sessionId: string) {
    if (this.owner.sessions[sessionId]?.subagent) return;

    return this.owner.perform(adapter => adapter.deleteSession(sessionId)).then(response => {
      if (!response) return;
      this.removeSession(sessionId);
      this.owner.changeStatus({ type: "sessionDeleted", sessionId, attached: !!this.owner.adapter?.keepsSessionsAttached });
      this.owner.notifySessionUpdate();
    });
  }

  private async forkSession(sessionId: string) {
    if (!this.owner.adapter || this.owner.state.status === "processing" || !this.owner.sessions[sessionId] || this.owner.sessions[sessionId].subagent) return;

    return this.owner.perform(adapter => adapter.forkSession(sessionId)).then(async response => {
      if (!response) return;

      const session = newSession(response.sessionId, `Fork of ${this.owner.sessions[sessionId]?.name ?? sessionId}`, {
        cwd: this.owner.sessions[sessionId]?.cwd, configOptions: response.configOptions || [],
      });

      this.owner.sessions[session.id] = session;
      this.owner.changeStatus({ type: "sessionForked" });
      this.owner.notifySessionUpdate();
      await this.onAcpSessionSwitch(session.id);
      return session.id;
    });
  }

  private renameSession(sessionId: string, title: string) {
    return this.owner.perform(adapter => adapter.setTitle(sessionId, title)).then(response => {
      const session = this.owner.sessions[sessionId];
      if (!response || !session) return false;
      session.name = response.title;
      this.owner.notifySessionUpdate();
      return true;
    });
  }

  private archiveSession(sessionId: string, archived: boolean) {
    return this.owner.perform(adapter => adapter.archiveSession(sessionId, archived)).then(response => {
      const session = this.owner.sessions[sessionId];
      if (!response || !session) return false;
      session.archived = archived;
      if (archived) this.detachSession(session);
      this.owner.notifySessionUpdate();
      return true;
    });
  }

  closeSession(sessionId: string) {
    return this.owner.perform(adapter => adapter.closeSession(sessionId)).then(response => {
      const session = this.owner.sessions[sessionId];
      if (!response || !session) return;
      this.detachSession(session);
      this.owner.notifySessionUpdate();
    });
  }

  private detachSession(session: IAcpSession) {
    session.loaded = false;
    session.activity = undefined;
    session.background = [];
    this.owner.adapter?.forgetSession?.(session.id);
    browserScopes.release(this.owner.workspace.id, session.id);
    this.owner.cancelPendingRequests(session.id);
    this.owner.changeStatus({ type: "sessionDetached", sessionId: session.id });
  }

  loadSessionOptions() {
    if (!this.owner.state.initialize?.agentCapabilities?.sessionCapabilities?.options) return;

    this.sessionConfig.clear();
    this.owner.perform(adapter => adapter.sessionOptions()).then(sessionOptions => {
      if (sessionOptions) this.owner.setState({ ...this.owner.state, sessionOptions });
    });
  }
}
