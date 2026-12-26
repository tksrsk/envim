import { appEvents } from "envim/shared/common/events";
import type { IAppState } from "envim/shared/common/types/app";
import { Emit } from "envim/shared/main/emit";

class AppStateStore {
  private state: IAppState = { workspaceId: "", workspaces: [], browser: { groups: [] } };

  constructor() {
    Emit.on(appEvents.request.windowInit, () => Emit.send(appEvents.notice.stateChanged, this.state));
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
    Emit.update(appEvents.notice.stateChanged, false, this.state);
  }

  updateWorkspace(id: string, recipe: (workspace: IAppState["workspaces"][number]) => IAppState["workspaces"][number]): void {
    this.update(state => ({ ...state, workspaces: state.workspaces.map(workspace => workspace.id === id ? recipe(workspace) : workspace) }));
  }
}

export const appState = new AppStateStore();
