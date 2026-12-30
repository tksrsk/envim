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

export type SubagentState = "RUN" | "WAIT" | "FAIL" | "DONE" | "DONE_STOPPED" | "NA";

export interface ISubagentCounts {
  run: number;
  wait: number;
  fail: number;
  done: number;
  stopped: number;
  unknown: number;
  total: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Any shape can arrive here, so every value is checked before it is read.
function subagentOf(session: unknown): Record<string, unknown> | undefined {
  return isObject(session) && isObject(session.subagent) ? session.subagent : undefined;
}

/** The state of a subagent session, or undefined when the session is not a subagent. */
export function subagentStatus(session: IAcpSession | null | undefined): SubagentState | undefined {
  const subagent = subagentOf(session);
  if (!subagent) return undefined;
  const state = subagent.state;
  if (!isObject(state)) return "NA";
  if (state.state === "running") return "RUN";
  if (state.state === "requires_action") return "WAIT";
  if (state.state !== "idle" || typeof state.stopReason !== "string") return "NA";
  return state.stopReason === "error" ? "FAIL" : state.stopReason === "cancelled" ? "DONE_STOPPED" : "DONE";
}

function statesOf(sessions: unknown): { session: IAcpSession; state: SubagentState }[] {
  if (!Array.isArray(sessions)) return [];
  return sessions.flatMap((session: IAcpSession) => {
    const state = subagentStatus(session);
    return state ? [{ session, state }] : [];
  });
}

export function countSubagents(sessions: IAcpSession[]): ISubagentCounts {
  const counts: ISubagentCounts = { run: 0, wait: 0, fail: 0, done: 0, stopped: 0, unknown: 0, total: 0 };
  const keys: Record<SubagentState, keyof ISubagentCounts> = {
    RUN: "run", WAIT: "wait", FAIL: "fail", DONE: "done", DONE_STOPPED: "stopped", NA: "unknown",
  };
  for (const { state } of statesOf(sessions)) {
    counts[keys[state]]++;
    counts.total++;
  }
  return counts;
}

/** With 5 or more subagents, the ones that need attention come first. The input is not changed. */
export function sortSubagents(sessions: IAcpSession[]): IAcpSession[] {
  const items = statesOf(sessions);
  const attention = ({ state }: { state: SubagentState }) => state === "WAIT" || state === "FAIL";
  const ordered = items.length < 5 ? items : [...items.filter(attention), ...items.filter(item => !attention(item))];
  return ordered.map(({ session }) => session);
}

export function allSubagentsDone(sessions: IAcpSession[]): boolean {
  const items = statesOf(sessions);
  return items.length > 0 && items.every(({ state }) => state === "DONE");
}

/** What a subagent reported about its own work. */
export function childWork({ subagent }: IAcpSession): "running" | "waiting" | "failed" | "cancelled" | undefined {
  const state = subagent?.state;
  if (state?.state === "running") return "running";
  if (state?.state === "requires_action") return "waiting";
  const stopReason = state?.state === "idle" && "stopReason" in state ? state.stopReason : undefined;
  return stopReason === "error" ? "failed" : stopReason === "cancelled" ? "cancelled" : undefined;
}

/** Why a subagent stopped with an error, when it said so. */
export function subagentReason(session: IAcpSession | null | undefined): string | undefined {
  const state = subagentOf(session)?.state;
  if (!isObject(state) || state.state !== "idle" || state.stopReason !== "error") return undefined;
  const message = isObject(state.error) ? state.error.message : undefined;
  return typeof message === "string" && message ? message : undefined;
}

/** The entries of the plans of a session, and how many of them are completed or failed. */
export function planProgress(session: IAcpSession) {
  const entries = [...session.plan, ...(session.plans ?? []).flatMap(plan => plan.type === "items" ? plan.entries : [])];
  return { entries, completed: entries.filter(entry => ["completed", "failed"].includes(entry.status)).length };
}
