import type * as AcpSDK from "@agentclientprotocol/sdk/unstable";
import type * as AcpV2 from "@agentclientprotocol/sdk/experimental/v2/unstable";

export interface IPermissionRequest {
  requestId: string;
  options: AcpSDK.PermissionOption[];
}

export interface IAcpTerminalOutput {
  output: string;
  truncated: boolean;
  exitStatus?: AcpSDK.TerminalExitStatus;
}

export interface IElicitationRequest {
  requestId: string;
  params: Extract<AcpSDK.CreateElicitationRequest, { mode: "form" | "url" }>;
}

export interface IAcpSession {
  id: string;
  name: string;
  loaded: boolean;
  cwd?: string;
  archived?: boolean;
  queued?: { id: string; text: string }[];
  activity?: "running" | "requires_action" | "idle" | "unknown";
  background?: { id: string; type: "terminal" | "tool_call" | "subagent"; label: string; cancel?: boolean }[];
  commands: AcpSDK.AvailableCommand[];
  configOptions: AcpSDK.SessionConfigOption[];
  usage?: AcpSDK.UsageUpdate;
  plan: AcpSDK.PlanEntry[];
  plans?: AcpSDK.PlanUpdateContent[];
  subagent?: AcpSDK.SubagentUpdate & { parentId: string };
}

export interface IAcpStatus {
  protocolVersion?: 1 | 2;
  status: "disconnected" | "connecting" | "connected" | "processing" | "authenticating";
  sessionId?: string;
  initialize?: AcpSDK.InitializeResponse;
  authStatus?: AcpV2.AuthStatusResponse;
  sessionOptions?: AcpSDK.SessionConfigOption[];
  agent?: IAcpRegistryAgent;
  elicitation?: IElicitationRequest;
  follow?: string;
  quota?: { pools: AcpSDK.QuotaPool[]; updatedAt: number };
}

export interface IAcpRegistryAgent {
  auth?: AcpSDK.AuthMethod;
  name: string;
  version?: string;
  description?: string;
  icon?: string;
  package: { command: string[]; env?: { [key: string]: string }; archive?: string };
  distribution?: {
    npx?: { package: string; args?: string[]; env?: { [key: string]: string } };
    uvx?: { package: string; args?: string[]; env?: { [key: string]: string } };
    binary?: { [platform: string]: { archive: string; cmd: string; args?: string[]; env?: { [key: string]: string } } };
  };
}
