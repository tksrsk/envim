import type { IBrowserState } from "envim/shared/common/types/browser";

export interface INotification {
  source: "agent" | "neovim" | "app";
  sessionId?: string;
  name: string;
  kind: "waiting" | "done" | "info" | "error";
  detail: string;
  // Only for a request of a subagent. `sessionId` and `name` stay those of its parent.
  childSessionId?: string;
  childName?: string;
  childRequest?: "permission" | "input";
}

export interface IAppState {
  workspaceId: string;
  workspaces: { id: string; path: string; acp?: { sessionId?: string; sessions: { id: string; name: string }[] } }[];
  browser: IBrowserState;
}
