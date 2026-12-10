import type { IAppState } from "common/interface";
import { Emit } from "main/emit";

class AppState {
  private state: IAppState = { workspaceId: "", workspaces: [], browser: { groups: [] } };

  constructor() {
    Emit.on("app:init", () => Emit.send("app:state", this.state));
  }

  get(): IAppState {
    return this.state;
  }

  current(): { workspaceId: string; sessionId?: string } {
    const { workspaceId, workspaces } = this.state;
    return { workspaceId, sessionId: workspaces.find(workspace => workspace.id === workspaceId)?.acp?.sessionId };
  }

  update(recipe: (state: IAppState) => IAppState): void {
    this.state = recipe(this.state);
    Emit.update("app:state", false, this.state);
  }

  updateWorkspace(id: string, recipe: (workspace: IAppState["workspaces"][number]) => IAppState["workspaces"][number]): void {
    this.update(state => ({ ...state, workspaces: state.workspaces.map(workspace => workspace.id === id ? recipe(workspace) : workspace) }));
  }
}

export const appState = new AppState();
