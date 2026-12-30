import { randomBytes } from "crypto";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { browserEvents } from "envim/shared/common/events";
import type { IElicitationRequest, IPermissionRequest } from "envim/shared/common/types/acp";
import { Emit } from "envim/shared/main/emit";
import { toolKey, type AcpOwner } from "envim/acp/main/adapter";

// What the agent asks the user: permissions for tools and elicitations.
export class AcpInteractions {
  readonly permission: Record<string, { sessionId: string; resolve: (response: AcpSDK.RequestPermissionResponse) => void }> = {};
  private readonly elicitation: { [key: string]: { request: IElicitationRequest, resolve: (response: AcpSDK.CreateElicitationResponse) => void } } = {};

  constructor(private readonly owner: AcpOwner) {}

  onAcpElicitationReply = (requestId: string, action?: AcpSDK.CreateElicitationResponse["action"], content?: AcpSDK.ElicitationAcceptAction["content"]): boolean => {
    const elicitation = this.elicitation[requestId];

    if (!elicitation || !action) {
      return false;
    }

    const response = { action, ...(content && { content }) } as AcpSDK.CreateElicitationResponse;

    const { params } = elicitation.request;

    elicitation.resolve(response);
    delete(this.elicitation[requestId]);

    if (this.owner.state.elicitation?.requestId === requestId) {
      this.owner.setState({ ...this.owner.state, elicitation: undefined });
    }

    const tool = Object.values(this.owner.tool).find(({ update }) =>
      (update._meta?.elicitationRequest as IElicitationRequest | undefined)?.requestId === requestId
    )?.update;

    if (tool && "sessionId" in params) {
      delete(tool._meta!.elicitationRequest);

      if (tool.toolCallId === requestId) {
        tool.status = response.action !== "accept" ? "failed" : params.mode === "url" ? "in_progress" : "completed";
      }

      this.owner.processToolUpdate(params.sessionId, tool);
    }

    if (response.action === "accept" && params.mode === "url") {
      Emit.share(browserEvents.request.tabOpen, params.url);
    }

    this.notifyResolved("sessionId" in params ? params.sessionId : undefined);
    return true;
  }

  onAcpPermissionReply = (requestId: string, optionId: string): boolean => {
    const pending = this.permission[requestId];
    if (!pending) return false;

    pending.resolve(optionId ? { outcome: { outcome: "selected", optionId } } : { outcome: { outcome: "cancelled" } });
    delete this.permission[requestId];

    const tool = Object.values(this.owner.tool).find(({ update }) =>
      (update._meta?.permissionRequest as IPermissionRequest | undefined)?.requestId === requestId
    );
    if (tool) {
      delete tool.update._meta!.permissionRequest;
      this.owner.processToolUpdate(tool.sessionId, tool.update);
    }

    this.notifyResolved(pending.sessionId);
    return true;
  }

  // Whether the session still waits for the answer to a permission or to a question.
  unresolved(sessionId: string): boolean {
    return Object.values(this.permission).some(pending => pending.sessionId === sessionId) ||
      Object.values(this.elicitation).some(({ request: { params } }) => "sessionId" in params && params.sessionId === sessionId);
  }

  // The notification of a subagent goes when the last of its requests is answered.
  private notifyResolved(sessionId?: string) {
    if (sessionId && !this.unresolved(sessionId)) this.owner.notifyResolved(sessionId);
  }

  async onRequestPermission(params: AcpSDK.RequestPermissionRequest, signal: AbortSignal): Promise<AcpSDK.RequestPermissionResponse> {
    const requestId = `perm_${randomBytes(16).toString("hex")}`;

    params.toolCall._meta = params.toolCall._meta || {};
    params.toolCall._meta.permissionRequest = { requestId, options: params.options };
    this.owner.processToolUpdate(params.sessionId, params.toolCall);
    this.owner.notify("waiting", params.toolCall.title ?? "", params.sessionId, "permission");

    return new Promise(resolve => {
      const cancel = () => this.onAcpPermissionReply(requestId, "");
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

  async onCreateElicitation(elicitation: AcpSDK.CreateElicitationRequest, signal: AbortSignal): Promise<AcpSDK.CreateElicitationResponse> {
    if (elicitation.mode !== "form" && elicitation.mode !== "url") {
      return { action: "decline" };
    }

    const requestId = `elicit_${randomBytes(16).toString("hex")}`;
    const params = elicitation as IElicitationRequest["params"];
    const request: IElicitationRequest = { requestId, params };

    if ("sessionId" in params) {
      const toolCall = (params.toolCallId && this.owner.tool[toolKey(params.sessionId, params.toolCallId)]?.update) || {
        toolCallId: requestId,
        title: params.message,
        kind: "other",
        status: "pending",
        _meta: params.mode === "url" ? { elicitationId: params.elicitationId } : {},
      };

      this.owner.processToolUpdate(params.sessionId, { ...toolCall, _meta: { ...toolCall._meta, elicitationRequest: request } });
      this.owner.notify("waiting", params.message, params.sessionId, "input");
    } else {
      this.owner.setState({ ...this.owner.state, elicitation: request });
    }

    return new Promise(resolve => {
      const cancel = () => this.onAcpElicitationReply(requestId, "cancel");
      this.elicitation[requestId] = { request, resolve: response => {
        signal.removeEventListener("abort", cancel);
        resolve(response);
      } };
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
    });
  }

  onCompleteElicitation(params: AcpSDK.CompleteElicitationNotification) {
    const tool = Object.values(this.owner.tool).find(({ update }) => update._meta?.elicitationId === params.elicitationId);

    if (tool) {
      this.owner.processToolUpdate(tool.sessionId, { ...tool.update, status: "completed" });
    }
  }

  cancelPendingRequests(sessionId?: string) {
    for (const [requestId, pending] of Object.entries(this.permission)) {
      if (sessionId === undefined || pending.sessionId === sessionId) this.onAcpPermissionReply(requestId, "");
    }
    for (const [requestId, { request: { params } }] of Object.entries(this.elicitation)) {
      if (sessionId === undefined || ("sessionId" in params && params.sessionId === sessionId)) {
        this.onAcpElicitationReply(requestId, "cancel");
      }
    }
  }
}
