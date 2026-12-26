import React from "react";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { IFormRequest, schema } from "envim/shared/common/schema";
import { IAcpStatus } from "envim/shared/common/types/acp";

import { useWorkspace } from "envim/shared/renderer/workspace";

import { canSendPrompt } from "envim/acp/renderer/status";

type Target = [sessionId: string, element: string];

function promptForm(target: Target, sendable: boolean) {
  return {
    id: "acp-prompt", title: "󰒊 Send to agent",
    schema: schema.object({ message: schema.string("Message", { format: "multiline" }) }, ["message"]),
    actions: [{ action: "send", name: "Send", color: "green", font: "󰒊", submit: true, disabled: !sendable }],
    reply: { event: acpEvents.local.promptFormReply, via: "share", args: target },
  } satisfies IFormRequest;
}

/** Asks for a message about an element of a page, and sends both to the session that the element was picked for. */
export function usePromptForm(status: IAcpStatus) {
  const { emit } = useWorkspace();
  const sendable = canSendPrompt(status);
  // The target of the open form. A ref, so that a change of the status cannot bring back a form that was just closed.
  const target = React.useRef<Target>(undefined);
  const requestForm = React.useEffectEvent(() => {
    if (target.current) emit.share(appEvents.local.workspaceFormRequested, promptForm(target.current, sendable));
  });

  React.useEffect(() => {
    emit.on(acpEvents.local.promptFormRequested, onAcpPromptFormRequested);
    emit.on(acpEvents.local.promptFormReply, onAcpPromptFormReply);

    return () => {
      emit.off(acpEvents.local.promptFormRequested, onAcpPromptFormRequested);
      emit.off(acpEvents.local.promptFormReply, onAcpPromptFormReply);
    };
  }, []);

  React.useEffect(() => requestForm(), [sendable]);

  function onAcpPromptFormRequested(...next: Target) {
    target.current = next;
    requestForm();
  }

  function onAcpPromptFormReply(sessionId: string, element: string, action?: string, values?: { message: string }) {
    target.current = undefined;
    if (action === "send" && values) emit.send(acpEvents.request.promptSend, sessionId, `${element} ${values.message.trim()}`);
  }
}
