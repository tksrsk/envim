import type { INotification } from "envim/shared/common/types/app";

export type NoticeItem = INotification & { workspaceId: string };

// What decides whether a notification is on screen already. `sessionId` is the session of the workspace that is shown.
export interface INoticeContext {
  current: string;
  visible: boolean;
  sessionId?: string;
  viewingId?: string;
}

// How many notifications of subagents the list shows at once.
export const SHOWN_CHILDREN = 3;

function isStatus({ kind }: INotification) {
  return kind === "waiting" || kind === "done";
}

// A request of a subagent. The session and the name of the notification are those of its parent.
export function isChild({ childSessionId, childRequest }: INotification) {
  return !!childSessionId && !!childRequest;
}

export function itemKey(item: NoticeItem) {
  return `${item.workspaceId}:${item.source}:${item.sessionId ?? ""}:${item.childSessionId ?? ""}:${isStatus(item) ? "" : item.detail}`;
}

export function notificationDetail({ kind, detail }: INotification) {
  return detail || (kind === "waiting" ? "Waiting for input" : "Completed");
}

export function childText({ childName, childRequest, detail }: INotification) {
  const name = childName || "Agent";
  return childRequest === "input" ? `${name} needs input: ${detail || "Asking for input"}` : `${name} is asking for permission: ${detail || "Asking for permission"}`;
}

// The newest three notifications of subagents, with the others in their place, and how many are left out.
export function visibleItems<T extends INotification>(items: T[]): { shown: T[]; hidden: number } {
  const newest = new Set<T>();
  let total = 0;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (!isChild(item)) continue;
    total++;
    if (newest.size < SHOWN_CHILDREN) newest.add(item);
  }

  return total <= SHOWN_CHILDREN ? { shown: items, hidden: 0 } : { shown: items.filter(item => !isChild(item) || newest.has(item)), hidden: total - SHOWN_CHILDREN };
}

// Whether the user is looking at what the notification is about, so that it is not listed.
export function suppressed(item: NoticeItem, { current, visible, sessionId, viewingId }: INoticeContext) {
  const { workspaceId, source, kind, detail } = item;
  if (!workspaceId || workspaceId !== current) return false;
  if (isChild(item)) return visible && item.childSessionId === viewingId;

  const viewing = visible ? sessionId : undefined;
  return (kind === "waiting" || kind === "done" && !detail) && (source === "neovim" || item.sessionId === viewing);
}

// The notifications without the one of the subagent. The session of the parent is not compared: it may be gone already.
export function resolve<T extends NoticeItem>(items: T[], workspaceId: string, childSessionId: string): T[] {
  let removed = 0;
  const next = items.filter(item => {
    const match = !!childSessionId && item.workspaceId === workspaceId && item.childSessionId === childSessionId;
    if (match) removed++;
    return !match;
  });

  return removed ? next : items;
}
