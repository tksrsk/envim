import type { WorkspaceEmit } from "envim/shared/main/emit";

// What a feature below neovim may know about a workspace.
export interface IWorkspaceHandle {
  readonly id: string;
  readonly emit: WorkspaceEmit;
  readonly cwd: string;
}
