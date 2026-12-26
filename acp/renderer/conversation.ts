import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

export type MessageKind = "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk";

/** Merges an update into the message it belongs to, or adds it at the end. */
export function filterMessages(messages: AcpSDK.SessionNotification[], curr: AcpSDK.SessionNotification, replaceTool: boolean): AcpSDK.SessionNotification[] {
  const update = curr.update;

  if (update.sessionUpdate === "session_message" || update.sessionUpdate === "session_message_chunk") {
    const index = messages.findIndex(msg => msg.sessionId === curr.sessionId
      && msg.update.sessionUpdate === "session_message" && msg.update.messageId === update.messageId);
    const previous = messages[index]?.update;
    const base = previous?.sessionUpdate === "session_message" ? previous : undefined;
    let merged: AcpSDK.SessionMessage & { sessionUpdate: "session_message" };
    if (update.sessionUpdate === "session_message_chunk") {
      const content = [...(base?.content ?? [])];
      const last = content.at(-1);
      if (last?.type === "text" && update.content.type === "text") {
        content[content.length - 1] = { ...last, text: last.text + update.content.text };
      } else {
        content.push(update.content);
      }
      merged = { ...base, sessionUpdate: "session_message", messageId: update.messageId, content };
    } else {
      merged = { ...base, ...update };
    }
    const notification = { ...curr, update: merged };
    return index < 0 ? [...messages, notification] : messages.map((msg, i) => i === index ? notification : msg);
  }

  if (update.sessionUpdate === "compaction_update" || update.sessionUpdate === "compaction_summary_chunk") {
    const index = messages.findIndex(msg => msg.sessionId === curr.sessionId && msg.update.sessionUpdate === "compaction_update" && msg.update.compactionId === update.compactionId);
    const previous = index < 0 ? undefined : messages[index].update as AcpSDK.CompactionUpdate & { sessionUpdate: "compaction_update" };
    const merged: AcpSDK.CompactionUpdate & { sessionUpdate: "compaction_update" } = update.sessionUpdate === "compaction_summary_chunk"
      ? { ...previous, sessionUpdate: "compaction_update", compactionId: update.compactionId, status: previous?.status || "in_progress", summary: [...(previous?.summary || []), update.content] }
      : { ...previous, ...update };
    const notification = { ...curr, update: merged };

    if (index < 0) return [...messages, notification];
    return messages.map((msg, i) => i === index ? notification : msg);
  }

  if ((update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "user_message_chunk" || update.sessionUpdate === "agent_thought_chunk") && update.messageId && update.content.type === "text") {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.sessionId !== curr.sessionId || (msg.update.sessionUpdate !== "agent_message_chunk" && msg.update.sessionUpdate !== "user_message_chunk" && msg.update.sessionUpdate !== "agent_thought_chunk") || msg.update.sessionUpdate !== update.sessionUpdate || msg.update.messageId !== update.messageId || msg.update.content.type !== "text") continue;
        update.content.text = `${msg.update.content.text}${update.content.text}`;
        messages[i] = curr;

        return [...messages];
    }
  }

  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
    const index = messages.findIndex(({ sessionId, update: previous }) =>
      sessionId === curr.sessionId && (previous.sessionUpdate === "tool_call" || previous.sessionUpdate === "tool_call_update") && previous.toolCallId === update.toolCallId
    );
    const previous = messages[index]?.update;
    if (previous?.sessionUpdate === "tool_call" || previous?.sessionUpdate === "tool_call_update") {
      if (replaceTool) return messages.map((message, i) => i === index ? curr : message);
      const meta: Record<string, unknown> = { ...previous._meta };
      delete meta.permissionRequest;
      delete meta.elicitationRequest;

      const notification: AcpSDK.SessionNotification = {
        ...curr, update: { ...previous, ...update, sessionUpdate: "tool_call_update", _meta: { ...meta, ...update._meta } },
      };
      return messages.map((message, i) => i === index ? notification : message);
    }
  }
  return [...messages, curr];
}

/** Puts the new content where the message was, or at the end when it is not there yet. */
export function replaceMessage(messages: AcpSDK.SessionNotification[], sessionId: string, kind: MessageKind, messageId: string,
  content: AcpSDK.ContentBlock[]): AcpSDK.SessionNotification[] {
  const matches = (message: AcpSDK.SessionNotification) => message.sessionId === sessionId
    && message.update.sessionUpdate === kind && message.update.messageId === messageId;
  const index = messages.findIndex(matches);
  const next = messages.filter(message => !matches(message));
  next.splice(index < 0 ? next.length : index, 0, ...content.map(block => ({
    sessionId, update: { sessionUpdate: kind, messageId, content: block },
  })));
  return next;
}
