import React from "react";

import { acpEvents } from "envim/shared/common/events";
import type { IAcpSession } from "envim/shared/common/types/acp";

import { useApp } from "envim/shared/renderer/appcontext";
import { useWorkspace } from "envim/shared/renderer/workspace";

import type { SubagentState } from "envim/acp/renderer/status";
import { PENDING_TTL, announceChanges, isViewable, reconcile, subagentsOf, type IPending } from "envim/acp/renderer/viewinglogic";

interface IViewingInput {
  // The session of the conversation. The subagents under it can be viewed.
  rootId?: string;
  sessions: IAcpSession[];
  panel: React.RefObject<HTMLElement | null>;
  // The element at the end of the conversation. Its parent is the box that scrolls.
  scroll: React.RefObject<HTMLElement | null>;
  // Called when the view went back to the conversation of the parent, with the subagents of that moment.
  onBack?: (subagents: IAcpSession[]) => void;
}

/**
 * Which subagent the panel shows, and the way in and out of its conversation. The id is kept in the shared state
 * of the app (`acp.viewingId`), and only the panel of the workspace that is shown writes it.
 */
export function useSubagentViewing({ rootId, sessions, panel, scroll, onBack }: IViewingInput) {
  const { acp: { visible, viewingId: shared }, updateApp } = useApp();
  const { active: workspaceActive, emit } = useWorkspace();
  const [pending, setPending] = React.useState<IPending>();
  const [tick, setTick] = React.useState(0);
  const [announcement, setAnnouncement] = React.useState("");

  const subagents = React.useMemo(() => subagentsOf(rootId, sessions), [rootId, sessions]);
  // An id that is not under the current parent is not shown, also before the reconcile has cleared it.
  const viewingId = React.useMemo(() => workspaceActive && isViewable(shared, rootId, sessions) ? shared : undefined, [workspaceActive, shared, rootId, sessions]);

  const parentScroll = React.useRef(0);
  const previous = React.useRef<ReadonlyMap<string, SubagentState>>(new Map());
  const shown = React.useRef<string | undefined>(undefined);
  // What the callbacks need to see at the time they run, not at the time of the draw that made them.
  const latest = React.useRef({ rootId, viewingId, workspaceActive, subagents, onBack });
  latest.current = { rootId, viewingId, workspaceActive, subagents, onBack };

  function remember() {
    parentScroll.current = scroll.current?.parentElement?.scrollTop ?? 0;
  }

  const write = React.useCallback((id: string | undefined) => {
    updateApp(app => app.acp.viewingId === id ? app : { ...app, acp: { ...app.acp, viewingId: id } });
  }, [updateApp]);

  React.useEffect(() => {
    const onAcpSubagentView = (childId: string, parentId: string) => setPending({ childId, parentId, from: latest.current.rootId, at: Date.now() });

    emit.on(acpEvents.local.subagentView, onAcpSubagentView);
    return () => emit.off(acpEvents.local.subagentView, onAcpSubagentView);
  }, [emit]);

  // The one place that applies a pending request and clears an id that does not belong to the parent.
  React.useEffect(() => {
    const result = reconcile({ workspaceActive, rootId, sessions, viewingId: shared, pending, now: Date.now() });

    if (result.changed) {
      if (latest.current.viewingId === undefined) remember();
      write(result.viewingId);
    }
    if (result.pending !== pending) {
      setPending(result.pending);
      return;
    }
    if (!pending || !workspaceActive) return;

    const remaining = pending.at + PENDING_TTL - Date.now();
    if (remaining <= 0) return;

    const timer = setTimeout(() => setTick(count => count + 1), remaining);
    return () => clearTimeout(timer);
  }, [workspaceActive, rootId, sessions, shared, visible, pending, tick]);

  React.useEffect(() => {
    const { next, text } = announceChanges(previous.current, subagents);
    previous.current = next;
    setAnnouncement(text);
  }, [subagents]);

  // After the conversation was switched: the child starts at the top and takes the focus, and the parent gets its place back.
  React.useLayoutEffect(() => {
    const before = shown.current;
    shown.current = viewingId;
    if (before === viewingId || !workspaceActive || !panel.current) return;

    const box = scroll.current?.parentElement;
    if (viewingId) {
      if (box) box.scrollTop = 0;
      panel.current.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
      return;
    }

    if (box) box.scrollTop = parentScroll.current;
    const rows = [...panel.current.querySelectorAll<HTMLElement>("[data-subagent-id]")];
    const row = rows.find(element => element.dataset.subagentId === before)?.querySelector<HTMLElement>("[data-subagent-open]");
    (row ?? panel.current.querySelector<HTMLElement>(".subagent-strip"))?.focus();
  }, [viewingId]);

  const openChild = React.useCallback((id: string) => {
    const current = latest.current;
    setPending(undefined);
    if (!current.workspaceActive || current.viewingId === id) return;

    if (current.viewingId === undefined) remember();
    current.viewingId = id;
    write(id);
  }, [write]);

  const back = React.useCallback(() => {
    const current = latest.current;
    setPending(undefined);
    if (current.viewingId === undefined) return;

    // A second call before the next draw finds nothing to go back from.
    current.viewingId = undefined;
    write(undefined);
    current.onBack?.(current.subagents);
  }, [write]);

  const messageCleared = React.useCallback((sessionIds: string[]) => {
    const id = latest.current.viewingId;
    if (id !== undefined && sessionIds.includes(id)) back();
  }, [back]);

  const onKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (e.key !== "Escape" || e.nativeEvent.isComposing || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || latest.current.viewingId === undefined) return;

    e.preventDefault();
    e.stopPropagation();
    back();
  }, [back]);

  return { subagents, viewingId, openChild, back, announcement, onKeyDown, messageCleared };
}
