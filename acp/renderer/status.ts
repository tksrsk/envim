import { IAcpSession, IAcpStatus } from "envim/shared/common/types/acp";

export const initialStatus: IAcpStatus = { status: "disconnected" };

// These are the only readers of the connection status and the session activity in the screen.

export function isDisconnected({ status }: IAcpStatus) {
  return status === "disconnected";
}

export function isConnecting({ status }: IAcpStatus) {
  return status === "connecting";
}

export function isAuthenticating({ status }: IAcpStatus) {
  return status === "authenticating";
}

export function isConnected({ status }: IAcpStatus) {
  return status === "connected" || status === "processing";
}

export function isBusy({ status }: IAcpStatus) {
  return status === "connecting" || status === "processing" || status === "authenticating";
}

/** v2 accepts a prompt while another one runs, and queues it. */
export function isQueueable({ status, protocolVersion }: IAcpStatus) {
  return protocolVersion === 2 && status === "processing";
}

export function canSuggestCommands(status: IAcpStatus) {
  return status.status !== "processing" || isQueueable(status);
}

export function canSendPrompt(status: IAcpStatus) {
  return !isBusy(status) || isQueueable(status);
}

export function isRunning({ status }: IAcpStatus, session: IAcpSession | null) {
  return status === "processing" && session?.activity !== "requires_action";
}

export function sessionMark({ activity, background }: IAcpSession): "waiting" | "running" | "idle" | undefined {
  if (activity === "requires_action") return "waiting";
  if (activity === "running" || background?.length) return "running";
  return activity === "idle" ? "idle" : undefined;
}

/** What a subagent reported about its own work. */
export function childWork({ subagent }: IAcpSession): "running" | "waiting" | "failed" | "cancelled" | undefined {
  const state = subagent?.state;
  if (state?.state === "running") return "running";
  if (state?.state === "requires_action") return "waiting";
  const stopReason = state?.state === "idle" && "stopReason" in state ? state.stopReason : undefined;
  return stopReason === "error" ? "failed" : stopReason === "cancelled" ? "cancelled" : undefined;
}
