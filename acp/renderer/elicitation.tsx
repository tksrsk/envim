import { Button } from "@mantine/core";

import { acpEvents, appEvents } from "envim/shared/common/events";
import { IElicitationRequest } from "envim/shared/common/types/acp";
import { IFormRequest, IFormSchema } from "envim/shared/common/schema";

import type { WorkspaceEmit } from "envim/shared/renderer/emit";
import { uiIcons } from "envim/shared/renderer/icons";

import { useWorkspace } from "envim/shared/renderer/workspace";

/** Opens the form of an elicitation. `onReplied` gets what the reply answered, and its action. */
export function requestElicitation(emit: WorkspaceEmit, { params, requestId }: IElicitationRequest, onReplied?: IFormRequest["onReplied"]) {
  emit.share(appEvents.local.workspaceFormRequested, {
    title: "󰋗 Elicitation", message: params.message,
    url: params.mode === "url" ? params.url : undefined,
    schema: params.mode === "form" ? params.requestedSchema as IFormSchema : undefined,
    actions: [
      { action: "accept", name: "Accept", color: "green", font: uiIcons.accept, submit: true },
      { action: "decline", name: "Decline", color: "red", font: uiIcons.decline },
      { action: "cancel", name: "Cancel", color: "gray", font: uiIcons.close },
    ],
    reply: { event: acpEvents.request.elicitationReply, via: "send", args: [requestId] },
    onReplied,
  } satisfies IFormRequest);
}

export function ElicitationComponent({ request }: { request: IElicitationRequest }) {
  const { emit } = useWorkspace();

  return (
    <Button variant="light" color="orange" size="xs" fullWidth leftSection={<i>󰋗</i>} onClick={() => requestElicitation(emit, request)}>
      Agent is asking for input
    </Button>
  );
}
