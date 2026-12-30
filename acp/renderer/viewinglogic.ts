import type { IAcpSession } from "envim/shared/common/types/acp";

import { subagentStatus, type SubagentState } from "envim/acp/renderer/status";

// The pure part of the switch between the conversation of a parent and the one of a subagent. It is kept apart
// from viewing.ts so that it can run without React.

/** How many steps up the parent ids are followed. A subagent deeper than this, or in a loop, is not a descendant. */
export const MAX_DEPTH = 16;

/** How long a request to open a subagent waits for the parent to become the current session. */
export const PENDING_TTL = 10000;

/** A request to open a subagent, which waits for the session of its parent to be the current one. */
export interface IPending {
  childId: string;
  parentId: string;
  // The session that was current when the request came.
  from?: string;
  at: number;
}

export interface IReconcileInput {
  workspaceActive: boolean;
  rootId?: string;
  sessions: IAcpSession[];
  viewingId?: string;
  pending?: IPending;
  now: number;
}

export interface IReconcileResult {
  viewingId?: string;
  pending?: IPending;
  changed: boolean;
}

// Any shape can arrive here, so every value is checked before it is read.
function parentOf(session: unknown): string | undefined {
  const subagent = typeof session === "object" && session !== null ? (session as IAcpSession).subagent : undefined;
  return typeof subagent === "object" && subagent !== null && typeof subagent.parentId === "string" ? subagent.parentId : undefined;
}

function indexOf(sessions: unknown): Map<string, IAcpSession> {
  const byId = new Map<string, IAcpSession>();
  if (!Array.isArray(sessions)) return byId;
  for (const session of sessions) if (typeof session?.id === "string") byId.set(session.id, session);
  return byId;
}

function below(session: IAcpSession, rootId: string, byId: Map<string, IAcpSession>): boolean {
  const seen = new Set<string>([session.id]);
  let current: IAcpSession | undefined = session;

  for (let step = 0; step < MAX_DEPTH; step++) {
    const parentId = parentOf(current);
    if (parentId === undefined) return false;
    if (parentId === rootId) return true;
    if (seen.has(parentId)) return false;
    seen.add(parentId);
    current = byId.get(parentId);
    if (!current) return false;
  }
  return false;
}

/** The subagents under the root session, at any depth, in the order of the sessions. */
export function subagentsOf(rootId: string | undefined, sessions: IAcpSession[]): IAcpSession[] {
  if (!rootId || !Array.isArray(sessions)) return [];

  const byId = indexOf(sessions);
  return [...byId.values()].filter(session => session.id !== rootId && below(session, rootId, byId));
}

/** Whether the session is in the sessions and under the root session. */
export function isViewable(id: string | undefined, rootId: string | undefined, sessions: IAcpSession[]): boolean {
  if (!id || !rootId || id === rootId) return false;

  const byId = indexOf(sessions);
  const session = byId.get(id);
  return !!session && below(session, rootId, byId);
}

/**
 * The one place that decides which subagent is viewed. It applies a pending request, and clears an id that
 * does not belong to the current parent. It gives the same pending back when nothing happened to it.
 */
export function reconcile({ workspaceActive, rootId, sessions, viewingId, pending, now }: IReconcileInput): IReconcileResult {
  // Only the workspace that is shown writes the id.
  if (!workspaceActive) return { viewingId, pending, changed: false };
  // The parent is not known yet, or this workspace has no session: wait for the pending, and keep no child.
  if (!rootId) return { viewingId: undefined, pending, changed: viewingId !== undefined };

  const byId = indexOf(sessions);
  let next = viewingId;
  let kept = pending;

  if (pending) {
    const child = byId.get(pending.childId);
    const parent = rootId === pending.parentId;
    // Waiting for the switch to the parent, or for a list of sessions that is older than the request.
    const waits = parent ? !byId.has(pending.parentId) && !child : rootId === pending.from;

    kept = undefined;
    if (now - pending.at < PENDING_TTL) {
      if (waits) kept = pending;
      else if (parent && child && below(child, rootId, byId)) next = pending.childId;
    }
  }

  const target = next === undefined ? undefined : byId.get(next);
  if (next !== undefined && !(target && next !== rootId && below(target, rootId, byId))) next = undefined;

  return { viewingId: next, pending: kept, changed: next !== viewingId };
}

/**
 * Tells which subagents changed to waiting or to failed since the previous states. A subagent that was not there
 * before is not told, so the first update says nothing.
 */
export function announceChanges(previous: ReadonlyMap<string, SubagentState>, sessions: IAcpSession[]): { next: Map<string, SubagentState>; text: string } {
  const next = new Map<string, SubagentState>();
  const waiting: string[] = [];
  const failed: string[] = [];

  for (const session of Array.isArray(sessions) ? sessions : []) {
    const state = subagentStatus(session);
    if (!state) continue;
    next.set(session.id, state);
    if (!previous.has(session.id) || previous.get(session.id) === state) continue;
    if (state === "WAIT") waiting.push(`${session.name} waiting`);
    if (state === "FAIL") failed.push(`${session.name} failed`);
  }

  const changed = [...waiting, ...failed];
  return { next, text: changed.length ? `${changed.length} ${changed.length === 1 ? "subagent" : "subagents"} changed: ${changed.join(", ")}` : "" };
}
