import type { IBrowserState } from "envim/shared/common/types/browser";

export interface INotification {
  source: "agent" | "neovim" | "app";
  sessionId?: string;
  name: string;
  kind: "waiting" | "done" | "info" | "error";
  detail: string;
}

export interface IAppState {
  workspaceId: string;
  workspaces: { id: string; path: string; acp?: { sessionId?: string; sessions: { id: string; name: string }[] } }[];
  browser: IBrowserState;
}
