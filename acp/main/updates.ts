import { randomBytes } from "crypto";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents, neovimEvents } from "envim/shared/common/events";
import { newSession, toolKey, type AcpOwner } from "envim/acp/main/adapter";

// Applies what the agent reports to the sessions and tools, and passes the messages on to the renderer.
export class AcpUpdates {
  private readonly lastMessageIds = new Map<string, { kind: string; id: string }>();

  constructor(private readonly owner: AcpOwner) {}

  // The next chunk without an id starts a new message.
  startMessage(sessionId: string) {
    this.lastMessageIds.delete(sessionId);
  }

  clear() {
    this.lastMessageIds.clear();
  }

  onSessionUpdate(params: AcpSDK.SessionNotification): void {
    const { sessionId, update } = params;
    const session = this.owner.sessions[sessionId];
    const isSubagentEvent = update.sessionUpdate === "subagent_update"
      || update.sessionUpdate === "session_message" || update.sessionUpdate === "session_message_chunk";
    if (!sessionId || (!(this.owner.adapter?.keepsSessionsAttached && session?.loaded) && sessionId !== this.owner.state.sessionId && !session?.subagent && !(isSubagentEvent && session?.loaded))) return;

    if (update.sessionUpdate === "subagent_update") {
      const { sessionUpdate: _, ...patch } = update;
      const child = this.owner.sessions[patch.sessionId];
      if (patch.sessionId === sessionId || (child && child.subagent?.parentId !== sessionId)) return;
      const attaching = this.owner.adapter?.attachmentMode?.(this.owner.rootSessionId(sessionId));
      const subagent = { ...child?.subagent, ...patch, parentId: sessionId };
      if (attaching === "load") {
        subagent.state = undefined;
        subagent.capabilities = undefined;
      }
      this.owner.sessions[patch.sessionId] = { ...child ?? newSession(patch.sessionId, "", { loaded: true }), name: subagent.title || patch.sessionId, subagent };
      if (subagent.state?.state !== child?.subagent?.state?.state) this.lastMessageIds.delete(patch.sessionId);
      if (!this.owner.adapter?.keepsSessionsAttached && subagent.state?.state === "idle" && subagent.state.stopReason === "cancelled") {
        this.owner.cancelPendingRequests(patch.sessionId);
      }
      this.owner.notifySessionUpdate();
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

    this.owner.notifySessionUpdate();
  }

  processToolUpdate(sessionId: string, toolCall: AcpSDK.ToolCallUpdate) {
    const key = toolKey(sessionId, toolCall.toolCallId);
    const prev = this.owner.tool[key]?.update || { _meta: {} };

    const meta = this.owner.adapter?.hasToolSnapshot?.(sessionId, toolCall.toolCallId)
      ? { ...toolCall._meta }
      : { ...prev._meta, ...toolCall._meta };
    toolCall = { ...prev, ...toolCall, _meta: meta }
    toolCall = this.owner.adapter?.decorateTool?.(toolCall) ?? toolCall;

    this.owner.tool[key] = { sessionId, update: toolCall };

    if (sessionId === this.owner.state.sessionId) this.followToolCall(toolCall);

    this.addMessage({
      sessionId,
      update: { sessionUpdate: "tool_call_update", ...toolCall }
    });

    if (!this.owner.adapter?.keepsSessionsAttached && (toolCall.status === "completed" || toolCall.status === "failed")) {
      delete this.owner.tool[key];
    }
  }

  private followToolCall(toolCall: AcpSDK.ToolCallUpdate) {
    const location = toolCall.locations?.[0];
    const uri = location && `file://${location.path}#L${location.line}`;

    if (this.owner.state.follow === undefined || !uri || uri === this.owner.state.follow || ["completed", "failed"].includes(toolCall.status || "")) return;

    this.owner.state.follow = uri;
    this.owner.workspace.emit.share(neovimEvents.internal.luaCall, "envim_follow_file", [uri]);
  }

  private onToolCallUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "tool_call" && params.update.sessionUpdate !== "tool_call_update") {
      return false;
    }

    this.processToolUpdate(params.sessionId, params.update);

    return true;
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

    this.owner.workspace.emit.send(acpEvents.notice.messageAdded, notification);
  }

  private onPlanUpdate(params: AcpSDK.SessionNotification): boolean {
    const { update, sessionId } = params;
    const session = this.owner.sessions[sessionId];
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

    const session = this.owner.sessions[params.sessionId];

    if (session) {
      session.commands = params.update.availableCommands;
      this.owner.notifySessionUpdate();
    }

    return true;
  }

  private onConfigOptionUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "config_option_update") {
      return false;
    }

    const session = this.owner.sessions[params.sessionId];

    if (session) {
      session.configOptions = params.update.configOptions;
      this.owner.notifySessionUpdate();
    }

    return true;
  }

  private onSessionInfoUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "session_info_update") {
      return false;
    }

    const session = this.owner.sessions[params.sessionId];

    if (session && params.update.title) {
      session.name = params.update.title;
      this.owner.notifySessionUpdate();
    }

    return true;
  }

  private onUsageUpdate(params: AcpSDK.SessionNotification): boolean {
    if (params.update.sessionUpdate !== "usage_update") {
      return false;
    }

    const session = this.owner.sessions[params.sessionId];

    if (session) {
      session.usage = params.update;
      this.owner.notifySessionUpdate();
    }

    return true;
  }
}
