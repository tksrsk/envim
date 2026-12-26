import { randomUUID } from "crypto";

import { browserEvents } from "envim/shared/common/events";
import { Emit } from "envim/shared/main/emit";
import { appState } from "envim/shared/main/state";
import { BrowserTools } from "envim/browser/main/tools";
import { browserTabs } from "envim/browser/main/tabs";

export class BrowserScopes {
  private readonly scopes = new Map<string, BrowserTools>();

  constructor() {
    Emit.on(browserEvents.request.shareToggle, (guestId: number, share: boolean) => {
      const { workspaceId, sessionId } = appState.current();
      const owner = share ? sessionId && this.scope(workspaceId, sessionId) : browserTabs.owner(guestId);
      if (owner && owner.workspaceId === workspaceId && owner.sessionId === sessionId) owner.toggle(guestId, share);
    });
  }

  scope(workspaceId: string, sessionId?: string): BrowserTools {
    const existing = [...this.scopes.values()].find(tools => sessionId && tools.workspaceId === workspaceId && tools.sessionId === sessionId);
    if (existing) return existing;

    const tools = new BrowserTools(randomUUID(), workspaceId, sessionId);
    this.scopes.set(tools.id, tools);
    return tools;
  }

  tools(id: string): BrowserTools | undefined {
    return this.scopes.get(id);
  }

  release(workspaceId: string, sessionId?: string): void {
    for (const tools of [...this.scopes.values()]) {
      if (tools.workspaceId !== workspaceId || (sessionId !== undefined && tools.sessionId !== sessionId)) continue;
      tools.dispose();
      this.scopes.delete(tools.id);
    }
  }
}

export const browserScopes = new BrowserScopes();
