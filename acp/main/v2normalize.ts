import type * as V2 from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IAcpSession, IAcpTerminalOutput } from "envim/shared/common/types/acp";
import { stripAnsi, type InitialConfig } from "envim/acp/main/adapter";

// Converts between the shapes of protocol 2 and the ones of protocol 1, which the rest of Envim uses.
export type TerminalState = V2.TerminalUpdate & { bytes?: Buffer };

export function normalizeInitialize(response: V2.InitializeResponse): AcpSDK.InitializeResponse {
  const session = response.capabilities?.session;
  return {
    protocolVersion: 2,
    agentInfo: response.info as AcpSDK.Implementation,
    authMethods: (response.authMethods ?? []).map(method => {
      if (method.type === "terminal") {
        const terminal = method as V2.AuthMethodTerminal;
        const env = terminal.env && Object.fromEntries(terminal.env.map(({ name, value }) => [name, value]));
        return { ...terminal, id: terminal.methodId, env };
      }
      return { ...method, id: method.methodId };
    }) as AcpSDK.AuthMethod[],
    agentCapabilities: {
      auth: { logout: response.authMethods?.length ? {} : undefined },
      quota: response.capabilities?.quota ? {} : undefined,
      promptCapabilities: {
        image: !!session?.prompt?.image,
        embeddedContext: !!session?.prompt?.embeddedContext,
        audio: !!session?.prompt?.audio,
      },
      mcpCapabilities: { http: !!session?.mcp?.http },
      sessionCapabilities: {
        additionalDirectories: session?.additionalDirectories,
        list: session ? {} : undefined,
        resume: session ? {} : undefined,
        close: session ? {} : undefined,
        delete: session?.delete ? {} : undefined,
        fork: session?.fork ? {} : undefined,
        archive: session?.archive ? {} : undefined,
        options: session?.options ? {} : undefined,
        title: session?.title ? {} : undefined,
        status: session?.status ? {} : undefined,
      },
    },
  };
}

export function normalizeConfig(options: V2.SessionConfigOption[] = []): AcpSDK.SessionConfigOption[] {
  return options.map(option => ({
    ...option,
    id: option.configId,
    ...("options" in option && Array.isArray(option.options) && {
      options: option.options.map(entry => "groupId" in entry ? { ...entry, group: entry.groupId } : entry),
    }),
  })) as AcpSDK.SessionConfigOption[];
}

export function normalizeActivity(state: V2.StateUpdate["state"]): IAcpSession["activity"] {
  return state === "running" || state === "requires_action" || state === "idle" ? state : "unknown";
}

export function configValue({ configId, value }: InitialConfig) {
  return typeof value === "boolean" ? { configId, type: "boolean" as const, value } : { configId, type: "id" as const, value };
}

export function patchMetadata(previous: V2.ToolCallUpdate["_meta"], patch: V2.ToolCallUpdate["_meta"]) {
  if (patch === undefined) return previous;
  if (patch === null) return null;
  const metadata = { ...previous };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete metadata[key];
    else metadata[key] = value;
  }
  return metadata;
}

export function terminalDisplay(terminal: TerminalState): IAcpTerminalOutput {
  return {
    output: stripAnsi(terminal.bytes?.toString() ?? ""),
    truncated: false,
    exitStatus: terminal.exitStatus as IAcpTerminalOutput["exitStatus"],
  };
}
