import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IAcpRegistryAgent, IAcpSession, IAcpStatus } from "envim/shared/common/types/acp";

export type AcpStatusChange =
  | { type: "started"; agent: IAcpRegistryAgent }
  | { type: "initialized"; initialize: AcpSDK.InitializeResponse; protocolVersion: 1 | 2; authStatus: IAcpStatus["authStatus"] }
  | { type: "authenticationStarted"; agent: IAcpRegistryAgent }
  | { type: "authenticationEnded"; agent: IAcpRegistryAgent; succeeded: boolean }
  | { type: "loggedOut" }
  | { type: "authStatusReceived"; authStatus: NonNullable<IAcpStatus["authStatus"]> }
  | { type: "workStarted" }
  | { type: "workFinished" }
  | { type: "sessionLoading"; sessionId: string }
  | { type: "sessionSelected"; sessionId: string }
  | { type: "sessionActivated"; sessionId: string; activity: IAcpSession["activity"] }
  | { type: "sessionCreated"; sessionId: string }
  | { type: "sessionForked" }
  // The attached ones are the agents that keep every session open, so that only the current one matters.
  | { type: "sessionDeleted"; sessionId: string; attached: boolean }
  | { type: "sessionDetached"; sessionId: string }
  | { type: "failed"; error: unknown; attached: boolean }
  | { type: "exited" };

export const initialStatus: IAcpStatus = { status: "disconnected" };

function needsAuth(authStatus: IAcpStatus["authStatus"], initialize?: AcpSDK.InitializeResponse) {
  return authStatus?.state === "unauthenticated" && !!initialize?.authMethods?.length;
}

/** v2 accepts a prompt while another one runs. `canSendPrompt` in `acp/renderer/status.ts` decides the same way. */
export function acceptsPrompt({ status, protocolVersion }: IAcpStatus) {
  return !["connecting", "processing", "authenticating"].includes(status) || (protocolVersion === 2 && status === "processing");
}

/** The only place that decides the connection status. It returns the same object when nothing changes. */
export function nextStatus(state: IAcpStatus, change: AcpStatusChange): IAcpStatus {
  switch (change.type) {
    case "started":
      return { status: change.agent.auth ? "authenticating" : "connecting", agent: change.agent };
    case "initialized": {
      const { initialize, protocolVersion, authStatus } = change;
      return { ...state, initialize, protocolVersion, authStatus, status: needsAuth(authStatus, initialize) ? "authenticating" : "connected" };
    }
    case "authenticationStarted":
      return { ...state, agent: change.agent };
    case "authenticationEnded":
      return { ...state, agent: change.agent, status: change.succeeded ? "connected" : "authenticating" };
    case "loggedOut":
      return { ...state, status: "authenticating" };
    case "authStatusReceived": {
      const { authStatus } = change;
      if (!state.initialize) return state;
      if (needsAuth(authStatus, state.initialize)) return { ...state, authStatus, status: "authenticating" };
      const resumed = ["authenticated", "not_required"].includes(authStatus.state) && state.status === "authenticating" && !state.agent?.auth;
      return { ...state, authStatus, status: resumed ? "connected" : state.status };
    }
    case "workStarted":
      return { ...state, status: "processing" };
    case "workFinished":
    case "sessionForked":
      return { ...state, status: "connected" };
    case "sessionLoading":
      return { ...state, status: "processing", sessionId: change.sessionId };
    case "sessionSelected":
      return { ...state, sessionId: change.sessionId };
    case "sessionActivated":
      return { ...state, sessionId: change.sessionId, status: change.activity === "running" || change.activity === "requires_action" ? "processing" : "connected" };
    case "sessionCreated":
      return { ...state, status: "connected", sessionId: change.sessionId };
    case "sessionDeleted":
      if (state.sessionId === change.sessionId) return { ...state, status: "connected", sessionId: undefined };
      return change.attached ? state : { ...state, status: "connected" };
    case "sessionDetached":
      return state.sessionId === change.sessionId ? { ...state, status: "connected", sessionId: undefined } : state;
    case "failed": {
      const { error, attached } = change;
      const authRequired = !!state.initialize?.authMethods?.length && error instanceof AcpSDK.RequestError && error.code === -32000;
      if (!authRequired && attached) return state;
      return { ...state, status: authRequired || state.agent?.auth ? "authenticating" : "connected" };
    }
    case "exited":
      return { ...initialStatus };
  }
}
