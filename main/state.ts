import type { IAppState } from "common/interface";
import { Emit } from "main/emit";

class AppState {
  private state: IAppState = { workspaceId: "", workspaces: [], browser: { tabs: [] } };

  constructor() {
    Emit.on("app:init", () => Emit.send("app:state", this.state));
  }

  get(): IAppState {
    return this.state;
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
