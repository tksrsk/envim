import type * as SDK from "@agentclientprotocol/sdk/unstable";
import type { IAcpSession, IAcpStatus, INotification } from "common/interface";
import type { BrowserTools } from "main/browser/mcp/tools";
import type { Workspace } from "main/envim/workspace";

export const clientInfo = { name: "Envim", title: "Envim Editor", version: "1.0.0" };

export async function sessionDirectories(host: AcpHost, browser: BrowserTools) {
  const capabilities = host.getState().initialize?.agentCapabilities;
  if (!capabilities?.mcpCapabilities?.http || !capabilities.sessionCapabilities?.additionalDirectories) return {};
  return { additionalDirectories: [await browser.sessionDirectory()] };
}

export function toolKey(sessionId: string, toolCallId: string) {
  return JSON.stringify([sessionId, toolCallId]);
}

export function stripAnsi(text: string) {
  // eslint-disable-next-line no-control-regex -- ANSI escape sequences use control characters.
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
}

export function newSession(id: string, name: string, fields: Partial<IAcpSession> = {}): IAcpSession {
  return { id, name, loaded: false, commands: [], configOptions: [], plan: [], ...fields };
}

export function listParams(host: AcpHost) {
  return { cwd: host.workspace.cwd, archived: host.getState().initialize?.agentCapabilities?.sessionCapabilities?.archive ? "include" as const : undefined };
}

export function addListedSession(host: AcpHost, { sessionId, cwd, title, updatedAt, archived }: {
  sessionId: string; cwd?: string | null; title?: string | null; updatedAt?: string | null; archived?: boolean | null;
}) {
  const entry = host.getSessions()[sessionId] ??= newSession(sessionId, title || updatedAt || sessionId, { cwd: cwd ?? undefined });
  entry.archived = !!archived;
}

export interface InitialConfig {
  configId: string;
  value: string | boolean;
}

interface SessionResult {
  sessionId: string;
  activity?: IAcpSession["activity"];
  configOptions?: SDK.SessionConfigOption[] | null;
  commands?: SDK.AvailableCommand[];
}

export interface AcpAdapter {
  readonly keepsSessionsAttached: boolean;
  initialize(stream: SDK.Stream): Promise<SDK.InitializeResponse | "fallback">;
  dispose(): void;
  authenticate(methodId: string): Promise<unknown>;
  logout(): Promise<unknown>;
  authStatus?(): Promise<IAcpStatus["authStatus"]>;
  quotaStatus(): Promise<SDK.QuotaStatusResponse | undefined>;
  listSessions(): void;
  createSession(configOptions: InitialConfig[]): Promise<SessionResult>;
  sessionOptions(): Promise<SDK.SessionConfigOption[]>;
  setTitle(sessionId: string, title: string): Promise<{ title: string }>;
  archiveSession(sessionId: string, archived: boolean): Promise<unknown>;
  closeSession(sessionId: string): Promise<unknown>;
  forkSession(sessionId: string): Promise<SessionResult>;
  switchSession(session: IAcpSession): Promise<void>;
  deleteSession(sessionId: string): Promise<unknown>;
  setConfig(sessionId: string, configId: string, value: string | boolean): Promise<{ configOptions: SDK.SessionConfigOption[] }>;
  prompt(sessionId: string, prompt: SDK.ContentBlock[]): void;
  cancelPrompt(sessionId: string): void;
  cancelBackground?(sessionId: string, type: "tool_call" | "terminal", id: string): void;
  observeFrame?(data: string): void;
  attachmentMode?(sessionId: string): "load" | "resume" | undefined;
  forgetSession?(sessionId: string): void;
  hasToolSnapshot?(sessionId: string, toolCallId: string): boolean;
  decorateTool?(tool: SDK.ToolCallUpdate): SDK.ToolCallUpdate;
  terminalExit?(data: { terminalId: string; exitCode: number }): void;
  terminalOutput?(data: { terminalId: string; output: string }): void;
}

export interface AcpHost {
  readonly workspace: Workspace;
  getState(): IAcpStatus;
  getSessions(): Record<string, IAcpSession>;
  getTools(): Record<string, { sessionId: string; update: SDK.ToolCallUpdate }>;
  clearTools(): void;
  setState(state: IAcpStatus): void;
  notify(kind: INotification["kind"], detail: string, sessionId?: string): void;
  reportError(error: unknown): void;
  notifySessionUpdate(): void;
  resetChildActivity(sessionId: string, cancel?: boolean): void;
  cancelPendingRequests(sessionId?: string): void;
  addMessage(message: SDK.SessionNotification): void;
  onSessionUpdate(update: SDK.SessionNotification): void;
  processToolUpdate(sessionId: string, update: SDK.ToolCallUpdate): void;
  onRequestPermission(params: SDK.RequestPermissionRequest, signal: AbortSignal): Promise<SDK.RequestPermissionResponse>;
  onCreateElicitation(params: SDK.CreateElicitationRequest, signal: AbortSignal): Promise<SDK.CreateElicitationResponse>;
  onCompleteElicitation(params: SDK.CompleteElicitationNotification): void;
  onAuthStatus(status: NonNullable<IAcpStatus["authStatus"]>): void;
  onQuotaStatus(status: SDK.QuotaStatusResponse): void;
  onTurnEnd(sessionId: string, stopReason: string): void;
}
