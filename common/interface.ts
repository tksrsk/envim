import * as AcpSDK from "@agentclientprotocol/sdk/unstable";
import * as McpTypes from "@modelcontextprotocol/client";
import type * as AcpV2 from "@agentclientprotocol/sdk/experimental/v2/unstable";

export type { ISetting } from "common/setting";

export interface IWindow {
  gid: number;
  revision: number;
  winid: number;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  focusable: boolean;
  focus: boolean;
  shadow: boolean;
  type: "normal" | "floating" | "external";
  status: "show" | "hide" | "delete";
}

export interface ICell {
  row: number;
  col: number;
  text: string;
  hl: string;
  width: number;
}

export interface IScroll {
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  cols: number;
}

export interface IHighlight {
  foreground?: number;
  background?: number;
  special?: number;
  reverse?: boolean;
  italic?: boolean;
  bold?: boolean;
  strikethrough?: boolean;
  underline?: boolean;
  underdouble?: boolean;
  undercurl?: boolean;
  underdotted?: boolean;
  underdashed?: boolean;
  altfont?: boolean;
  blend?: number;
  url?: string;
}

export interface ITab {
  name: string;
  buffer: number;
  active: boolean;
}

export interface IBuffer {
  name: string;
  buffer: number;
  active: boolean;
}

export interface IMessage {
  id?: number | string;
  kind: string;
  append?: boolean;
  contents: { hl: string, content: string }[];
}

export interface IMode {
  cursor_shape: "block" | "horizontal" | "vertical";
  cell_percentage: number;
  attr_id: string;
  name: string;
  short_name: string;
}

export interface IMenu {
  name: string;
  active: boolean;
  hidden: boolean;
  mappings: { [k: string]: { enabled: boolean; rhs: string; } };
  submenus?: IMenu[];
}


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

export interface IMcpApp {
  upstreamId: string;
  server: string;
  tool: string;
  request: McpTypes.CallToolRequest["params"];
  resource: McpTypes.TextResourceContents;
  result: McpTypes.CallToolResult;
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

export interface INotification {
  source: "agent" | "neovim" | "app";
  sessionId?: string;
  name: string;
  kind: "waiting" | "done" | "info" | "error";
  detail: string;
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

export interface IBrowserViewport {
  device?: string;
  style: { width: number; height: number };
}

export interface IBrowserTab {
  id: number;
  favicon?: string;
  focused: boolean;
  url: string;
  title: string;
  loading: boolean;
  zoom: number;
  search?: string;
  viewport?: IBrowserViewport;
}

export interface IBrowserGroup {
  id: string;
  name?: string;
  tabs: IBrowserTab[];
  focus?: number;
  active?: number;
  sessionId?: string;
}

export interface IBrowserPassword {
  host: string;
  user: string;
}

export type BrowserDropSide ="before" | "after" | "join";

export interface IBrowserState {
  selected?: number;
  groups: IBrowserGroup[];
}

export interface IAppState {
  workspaceId: string;
  workspaces: { id: string; path: string; acp?: { sessionId?: string; sessions: { id: string; name: string }[] } }[];
  browser: IBrowserState;
}

type BrowserRectangle = { x: number; y: number; width: number; height: number };

export type BrowserTabCommand =
  | [action: "picking", enabled: boolean]
  | [action: "back" | "forward" | "reload" | "stop" | "stop-find" | "send-escape" | "focus" | "devtools"]
  | [action: "navigate", url: string]
  | [action: "find", text: string, forward?: boolean, origin?: BrowserRectangle]
  | [action: "zoom", step: number]
  | [action: "viewport", device: string | null]
  | [action: "selection", bounds: BrowserRectangle | null]
  | [action: "capture", bounds?: BrowserRectangle]
  | [action: "cursor", position: { point: BrowserRectangle; selection: BrowserRectangle }]
  | [action: "cursor-hints", request: BrowserRectangle | string | null]
  | [action: "cursor-click", position: BrowserRectangle]
  | [action: "scroll", scroll: { direction: "h" | "j" | "k" | "l" | "u" | "d"; point: BrowserRectangle }]
  | [action: "scroll-edge", edge: "top" | "bottom"];
