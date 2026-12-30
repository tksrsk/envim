import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IAcpRegistryAgent, IAcpSession, IAcpStatus } from "envim/shared/common/types/acp";
import type { ISetting } from "envim/shared/common/setting";

import { workspaceInternal, workspaceLocal, workspaceNotice, workspaceRequest } from "envim/shared/common/events/define";

type SettingKey = "customs" | "mcpServers";
type ElicitationReply = [requestId: string, action?: AcpSDK.CreateElicitationResponse["action"], values?: AcpSDK.ElicitationAcceptAction["content"]];
type MessageKind = "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk";

export const acpEvents = {
  request: {
    agentStart: workspaceRequest<[agent: IAcpRegistryAgent]>("acp:agent:start"),
    agentStop: workspaceRequest("acp:agent:stop"),
    authAuthenticate: workspaceRequest<[methodId: string, action?: string, env?: { [key: string]: string }]>("acp:auth:authenticate"),
    authLogout: workspaceRequest("acp:auth:logout"),
    // Answers whether a pending question was answered.
    elicitationReply: workspaceRequest<ElicitationReply, boolean>("acp:elicitation:reply"),
    // Answers whether a pending request was answered.
    permissionReply: workspaceRequest<[requestId: string, optionId: string], boolean>("acp:permission:reply"),
    followToggle: workspaceRequest("acp:follow:toggle"),
    backgroundCancel: workspaceRequest<[sessionId: string, type: "tool_call" | "terminal", id: string]>("acp:background:cancel"),
    // Answers whether the agent got the message.
    promptSend: workspaceRequest<[sessionId: string, text: string, files?: string[], attachments?: AcpSDK.ContentBlock[], skill?: string], boolean>("acp:prompt:send"),
    // Answers whether a cancel was requested.
    promptCancel: workspaceRequest<[sessionId: string], boolean>("acp:prompt:cancel"),
    quotaRefresh: workspaceRequest("acp:quota:refresh"),
    registryList: workspaceRequest<[], IAcpRegistryAgent[]>("acp:registry:list"),
    sessionCreate: workspaceRequest("acp:session:create"),
    sessionSwitch: workspaceRequest<[sessionId: string]>("acp:session:switch"),
    sessionReply: workspaceRequest<[sessionId: string, action?: string, values?: { title?: string; fork?: boolean; archived?: boolean }]>("acp:session:reply"),
    configSet: workspaceRequest<[configId: string, value: string | boolean]>("acp:config:set"),
  },
  internal: {
    stdoutReceived: workspaceInternal<[data: string]>("acp:stdout:received"),
    agentExited: workspaceInternal<[code: number, generation?: number]>("acp:agent:exited"),
    terminalReceived: workspaceInternal<[data: { terminalId: string; output: string }]>("acp:terminal:received"),
    terminalExited: workspaceInternal<[data: { terminalId: string; exitCode: number }]>("acp:terminal:exited"),
  },
  notice: {
    statusChanged: workspaceNotice<[status: IAcpStatus]>("acp:status:changed"),
    sessionUpdated: workspaceNotice<[sessionId: string | undefined, sessions: IAcpSession[]]>("acp:session:updated"),
    messageAdded: workspaceNotice<[message: AcpSDK.SessionNotification]>("acp:message:added"),
    messageReplaced: workspaceNotice<[sessionId: string, kind: MessageKind, messageId: string, content: AcpSDK.ContentBlock[]]>("acp:message:replaced"),
    messageCleared: workspaceNotice<[sessionIds: string[]]>("acp:message:cleared"),
    fileAdded: workspaceNotice<[file: string]>("acp:file:added"),
  },
  local: {
    // The element is the text that describes a picked element of a page to the agent.
    promptFormRequested: workspaceLocal<[sessionId: string, element: string]>("acp:prompt-form:requested"),
    promptFormReply: workspaceLocal<[sessionId: string, element: string, action?: string, values?: { message: string }]>("acp:prompt-form:reply"),
    // Asks the panel to show the conversation of a subagent. The parent is the session that the subagent belongs to.
    subagentView: workspaceLocal<[childSessionId: string, parentSessionId: string]>("acp:subagent:view"),
    settingReply: workspaceLocal<[key: SettingKey, index: number | undefined, action?: string, item?: ISetting["acp"][SettingKey][number]]>("acp:setting:reply"),
  },
};
