import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IAcpSession, IElicitationRequest } from "envim/shared/common/types/acp";

import { uiIcons } from "envim/shared/renderer/icons";

import { planProgress, subagentReason, subagentStatus, type ISubagentCounts, type SubagentState } from "envim/acp/renderer/status";

// The pure part of the subagent rows. It is kept apart from subagent.tsx so that it can run without React.

export interface ISubagentRequest {
  kind: "permission" | "input";
  id: string;
  text: string;
  allowOptionId?: string;
  // The question itself, to open its form. The id tells which one it is, so rows do not compare it.
  elicitation?: IElicitationRequest;
}

export interface ISubagentRow {
  id: string;
  name: string;
  state: SubagentState;
  plan?: string;
  reason?: string;
  canCancel: boolean;
  request?: ISubagentRequest;
}

/** What a row waits for after Cancel or Allow was pressed. */
export type SubagentBusy = { kind: "cancel" } | { kind: "allow"; requestId: string };

export const BUSY_TIMEOUT = 10000;

interface IStateView {
  // A running subagent shows the loader of the app. The other states show a glyph of the icon font, in a Mantine color.
  spinner: boolean;
  glyph: string;
  color?: string;
  // The words are for the reading name only. They are not shown.
  label: string;
  stopped: boolean;
  name: string;
}

// The icons and colors are the ones of the plan entries and the tool calls: pending is yellow, success green, error red,
// a stopped one gray. Each state differs from the others by its icon, so color is never the only cue.
export const STATE_VIEW: Record<SubagentState, IStateView> = {
  RUN: { spinner: true, glyph: "", label: "RUN", stopped: false, name: "Running" },
  WAIT: { spinner: false, glyph: uiIcons.pending, color: "yellow", label: "WAIT", stopped: false, name: "Waiting" },
  FAIL: { spinner: false, glyph: uiIcons.error, color: "red", label: "FAIL", stopped: false, name: "Failed" },
  DONE: { spinner: false, glyph: uiIcons.success, color: "green", label: "DONE", stopped: false, name: "Done" },
  DONE_STOPPED: { spinner: false, glyph: uiIcons.stop, color: "gray", label: "DONE", stopped: true, name: "Done (stopped)" },
  NA: { spinner: false, glyph: uiIcons.info, color: "dimmed", label: "N/A", stopped: false, name: "Status unknown" },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The option that Allow sends: the first one that allows once, else the first one that allows always. */
export function allowOptionId(options: unknown): string | undefined {
  if (!Array.isArray(options)) return undefined;
  const find = (kind: string) => options.find(option => isObject(option) && option.kind === kind && typeof option.optionId === "string")?.optionId;
  return find("allow_once") ?? find("allow_always");
}

function requestOf(update: AcpSDK.SessionUpdate): ISubagentRequest | undefined {
  const meta = isObject(update) && isObject(update._meta) ? update._meta : undefined;
  const permission = meta?.permissionRequest;
  if (isObject(permission) && typeof permission.requestId === "string" && Array.isArray(permission.options)) {
    const title = (update as { title?: unknown }).title;
    return { kind: "permission", id: permission.requestId, text: typeof title === "string" && title ? title : "Asking for permission", allowOptionId: allowOptionId(permission.options) };
  }
  const elicitation = meta?.elicitationRequest;
  if (isObject(elicitation) && typeof elicitation.requestId === "string" && isObject(elicitation.params)) {
    const message = elicitation.params.message;
    return { kind: "input", id: elicitation.requestId, text: typeof message === "string" && message ? message : "Asking for input",
      elicitation: { requestId: elicitation.requestId, params: elicitation.params as IElicitationRequest["params"] } };
  }
  return undefined;
}

/** The request each session waits for: its last one in the conversation. One pass over the messages. */
export function pendingRequests(messages: AcpSDK.SessionNotification[]): Map<string, ISubagentRequest> {
  const requests = new Map<string, ISubagentRequest>();
  for (const message of messages) {
    const update = isObject(message) ? message.update : undefined;
    if (!isObject(update) || (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")) continue;
    const request = requestOf(update as AcpSDK.SessionUpdate);
    if (request && typeof message.sessionId === "string") requests.set(message.sessionId, request);
  }
  return requests;
}

function planLabel(session: IAcpSession): string | undefined {
  const { entries, completed } = planProgress(session);
  if (entries.length) return `plan ${completed}/${entries.length}`;
  return session.plans?.length ? "plan ?/?" : undefined;
}

export function toSubagentRow(session: IAcpSession, request: ISubagentRequest | undefined): ISubagentRow {
  const state = subagentStatus(session) ?? "NA";
  const active = state === "RUN" || state === "WAIT";
  return {
    id: session.id,
    name: session.name,
    state,
    plan: planLabel(session),
    reason: state === "FAIL" ? subagentReason(session) ?? "No reason given" : undefined,
    canCancel: active && !!session.subagent?.capabilities?.cancel,
    request: state === "WAIT" ? request : undefined,
  };
}

/** Compares what a row shows, not the session it came from: a new object with the same content is the same row. */
export function sameSubagentRow(a: ISubagentRow, b: ISubagentRow): boolean {
  return a.id === b.id && a.name === b.name && a.state === b.state && a.plan === b.plan && a.reason === b.reason && a.canCancel === b.canCancel
    && (a.request === b.request || (!!a.request && !!b.request && a.request.kind === b.request.kind && a.request.id === b.request.id
      && a.request.text === b.request.text && a.request.allowOptionId === b.request.allowOptionId));
}

export function ariaLabel(row: ISubagentRow, selected = false): string {
  const view = STATE_VIEW[row.state];
  return `${view.label}${view.stopped ? " stopped" : ""} ${row.name}${row.plan ? ` ${row.plan}` : ""}, ${view.name}${selected ? ", viewing" : ""}`;
}

/** What the button of the strip shows. Failed and stopped subagents count as finished, like the failed entries of a plan. */
export function stripProgress({ done, fail, stopped, total }: ISubagentCounts): { text: string; label: string } {
  const finished = done + fail + stopped;
  return { text: `${finished}/${total}`, label: `Subagents, ${finished} of ${total} finished` };
}

/** Whether a row stops waiting for the answer of Cancel or Allow: the work or the request moved on, or too much time passed. */
export function shouldResetBusy(busy: SubagentBusy, row: ISubagentRow, elapsedMs: number): boolean {
  if (elapsedMs >= BUSY_TIMEOUT) return true;
  return busy.kind === "cancel" ? row.state !== "RUN" && row.state !== "WAIT" : row.request?.id !== busy.requestId;
}
