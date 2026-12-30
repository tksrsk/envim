import React from "react";
import { Box, Button, Group, Loader, Stack, Text, UnstyledButton, ActionIcon } from "@mantine/core";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import { acpEvents } from "envim/shared/common/events";
import type { IAcpSession } from "envim/shared/common/types/acp";

import { CollapseComponent } from "envim/shared/renderer/collapse";
import { uiIcons } from "envim/shared/renderer/icons";
import { useWorkspace } from "envim/shared/renderer/workspace";

import { requestElicitation } from "envim/acp/renderer/elicitation";
import { countSubagents, sortSubagents, subagentStatus, type SubagentState } from "envim/acp/renderer/status";
import {
  BUSY_TIMEOUT, STATE_VIEW, ariaLabel, pendingRequests, shouldResetBusy, sameSubagentRow, stripProgress, toSubagentRow,
  type ISubagentRow, type SubagentBusy,
} from "envim/acp/renderer/subagentrow";

// The rows, the button of the strip and the breadcrumb of the subagents, and the subagent inside a conversation.
// This file must not import message.tsx: that one imports this one and hands over the children and the icon.

function IconComponent({ state }: { state: SubagentState }) {
  const { spinner, glyph, color } = STATE_VIEW[state];

  // The same icons as the plan entries and the tool calls. The state is told by aria-label, not by this icon.
  return <Box component="span" c={color} className="subagent-icon" data-state={state} aria-hidden="true">{spinner ? <Loader size="1em" /> : <i>{glyph}</i>}</Box>;
}

interface IRowProps {
  row: ISubagentRow;
  selected: boolean;
  onOpen: (childSessionId: string) => void;
}

// Compares what the row shows. The session and the callback are not compared: they are new for every update.
const SubagentRow = React.memo(({ row, selected, onOpen }: IRowProps) => {
  const { emit } = useWorkspace();
  const [busy, setBusy] = React.useState<SubagentBusy>();
  const [error, setError] = React.useState<string>();
  const mounted = React.useRef(true);
  const { request } = row;
  const allow = request?.kind === "permission" ? request.allowOptionId : undefined;

  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A failure is told until the state or the request moves on.
  React.useEffect(() => setError(undefined), [row.state, request?.id]);

  React.useEffect(() => {
    if (busy && shouldResetBusy(busy, row, 0)) setBusy(undefined);
  }, [busy, row]);

  React.useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setBusy(undefined), BUSY_TIMEOUT);
    return () => clearTimeout(timer);
  }, [busy]);

  async function onSend(next: SubagentBusy, send: () => Promise<boolean | undefined>, refused: string) {
    setError(undefined);
    setBusy(next);
    // Only a plain true says that the request was taken. Emit answers undefined for a request that failed.
    const result = await send().catch(() => undefined);
    if (!mounted.current || result === true) return;
    setBusy(undefined);
    setError(result === false ? refused : "Request failed");
  }

  function onReply() {
    setError(undefined);
    if (request?.kind !== "input" || !request.elicitation) return setError("Request is no longer pending");

    // Closing the form is not an answer: it comes without an action, and the question stays.
    requestElicitation(emit, request.elicitation, (result, action) => {
      if (!mounted.current || action === undefined || result === true) return;
      setError(result === false ? "Request is no longer pending" : "Request failed");
    });
  }

  return (
    <div role="listitem" className="subagent-row" data-subagent-id={row.id} data-state={row.state} data-selected={selected || undefined}>
      <UnstyledButton data-subagent-open className="subagent-main" aria-label={ariaLabel(row, selected)} aria-current={selected ? "true" : undefined} onClick={() => onOpen(row.id)}>
        <IconComponent state={row.state} />
        <span className="subagent-name">{row.name}</span>
        {row.plan && <span className="subagent-plan">{row.plan}</span>}
      </UnstyledButton>
      {row.reason && <Text size="xs" c="red" className="subagent-reason">{row.reason}</Text>}
      {row.state === "WAIT" && <Text size="xs" className="subagent-ask">{request?.text ?? "Waiting for a response"}</Text>}
      <Group gap={4} className="subagent-actions">
        {allow && request && (
          <Button size="compact-xs" variant="light" color="green" aria-label={`Allow: ${request.text}`} disabled={busy?.kind === "allow"}
            onClick={() => onSend({ kind: "allow", requestId: request.id }, () => emit.send(acpEvents.request.permissionReply, request.id, allow), "Request is no longer pending")}>
            Allow
          </Button>
        )}
        {request?.kind === "input" && <Button size="compact-xs" variant="light" color="orange" onClick={onReply}>Reply</Button>}
        {row.canCancel && (
          <Button size="compact-xs" variant="subtle" color="red" disabled={busy?.kind === "cancel"}
            onClick={() => onSend({ kind: "cancel" }, () => emit.send(acpEvents.request.promptCancel, row.id), "Cancel is not available")}>
            {busy?.kind === "cancel" ? "Cancelling…" : "Cancel"}
          </Button>
        )}
      </Group>
      <Text size="xs" c="red" role="status" aria-live="polite" className="subagent-error">{error}</Text>
    </div>
  );
}, (a, b) => a.selected === b.selected && sameSubagentRow(a.row, b.row));

interface IListProps {
  sessions: IAcpSession[];
  // Where the requests that the subagents wait for are looked up.
  messages: AcpSDK.SessionNotification[];
  viewingId?: string;
  onOpen: (childSessionId: string) => void;
}

export function SubagentList({ sessions, messages, viewingId, onOpen }: IListProps) {
  // The rows get one function for good, which calls the latest onOpen.
  const latest = React.useRef(onOpen);
  latest.current = onOpen;
  const open = React.useCallback((id: string) => latest.current(id), []);
  const requests = React.useMemo(() => pendingRequests(messages), [messages]);
  const rows = React.useMemo(() => sortSubagents(sessions).map(session => toSubagentRow(session, requests.get(session.id))), [sessions, requests]);

  if (!rows.length) return null;

  return (
    <div role="list" className="subagent-list">
      {rows.map(row => <SubagentRow key={row.id} row={row} selected={row.id === viewingId} onOpen={open} />)}
    </div>
  );
}

type StripProps = { sessions: IAcpSession[] } & Omit<React.ComponentProps<typeof Button<"button">>, "children" | "leftSection" | "aria-label">;

/** The chip of the strip. The panel gives it the props of the other chips (chipProps, title, aria-expanded, onClick). */
export function SubagentStripButton({ sessions, className, ...props }: StripProps) {
  const counts = countSubagents(sessions);
  if (!counts.total) return null;

  const { text, label } = stripProgress(counts);

  return (
    <Button {...props} className={["subagent-strip", className].filter(Boolean).join(" ")} aria-label={label} leftSection={<i>{uiIcons.agent}</i>}>{text}</Button>
  );
}

export function SubagentBreadcrumb({ name, reason, onBack }: { name: string; reason?: string; onBack: () => void }) {
  return (
    <nav aria-label="Breadcrumb" className="subagent-breadcrumb">
      <Group gap={4} wrap="nowrap">
        <ActionIcon size="sm" variant="subtle" color="gray" title="Back to parent conversation" aria-label="Back to parent conversation" onClick={onBack}>{"<"}</ActionIcon>
        <Text component="span" size="xs" truncate className="subagent-name" aria-current="page" tabIndex={-1}>{name}</Text>
      </Group>
      {reason && <Text size="xs" c="red" className="subagent-reason">{reason}</Text>}
    </nav>
  );
}

interface IMessageProps {
  session: IAcpSession;
  open: boolean;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}

/** A subagent inside the conversation of its parent. `children` are its plans and its own conversation. */
export function SubagentMessageComponent({ session, open, icon, children }: IMessageProps) {
  const { emit } = useWorkspace();
  const child = session.subagent!;
  const state = subagentStatus(session);
  const active = state === "RUN" || state === "WAIT";
  const outcome = state === "DONE_STOPPED" ? "Cancelled" : state === "FAIL" ? "Failed" : undefined;
  const color = state === "WAIT" ? "yellow" : state === "FAIL" ? "red" : state === "DONE_STOPPED" ? "gray" : undefined;

  return (
    <CollapseComponent label={session.name} badge={outcome} open={open}
      icon={state === "RUN" ? <Loader size="1em" /> : <Box component="span" c={color}>{icon}</Box>}
    >
      <Stack gap={4} pl="xs">
        {child.description && <Text size="xs">{child.description}</Text>}
        {child.capabilities?.cancel && active && (
          <Button size="compact-xs" variant="subtle" color="red" onClick={() => emit.send(acpEvents.request.promptCancel, session.id)}>
            Cancel work
          </Button>
        )}
        {children}
      </Stack>
    </CollapseComponent>
  );
}
