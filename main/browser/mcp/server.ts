import { randomUUID } from "crypto";
import { createServer, IncomingMessage, ServerResponse } from "http";
import { AddressInfo } from "net";

import { Emit } from "main/emit";
import { appState } from "main/state";
import { BrowserTools } from "main/browser/mcp/tools";
import { EMPTY_TAB_PATH, MOCK_HEADERS, MOCK_PATH } from "main/browser/mcp/preview";
import { browserTabs } from "main/browser/tabs";

const HOST = "127.0.0.1";

export class BrowserServer {
  private readonly scopes = new Map<string, BrowserTools>();
  private port?: Promise<number>;

  constructor() {
    Emit.on("browser:share:toggle", (guestId: number, share: boolean) => {
      const { workspaceId, sessionId } = appState.current();
      const owner = share ? sessionId && this.scope(workspaceId, sessionId) : browserTabs.owner(guestId);
      if (owner && owner.workspaceId === workspaceId && owner.sessionId === sessionId) owner.toggle(guestId, share);
    });
  }

  scope(workspaceId: string, sessionId?: string): BrowserTools {
    const existing = [...this.scopes.values()].find(tools => sessionId && tools.workspaceId === workspaceId && tools.sessionId === sessionId);
    if (existing) return existing;

    const tools = new BrowserTools(randomUUID(), workspaceId, sessionId, () => this.origin());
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

  private origin(): Promise<string> {
    this.port ??= new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => this.onRequest(req, res));

      server.once("error", reject);
      server.listen(0, HOST, () => resolve((server.address() as AddressInfo).port)).unref();
    }).catch(error => {
      this.port = undefined;
      throw error;
    });

    return this.port.then(port => `http://${HOST}:${port}`);
  }

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    const path = req.url?.split("?")[0] ?? "";
    if (req.method !== "GET") {
      res.writeHead(404).end();
    } else if (path === EMPTY_TAB_PATH) {
      res.writeHead(200, MOCK_HEADERS).end("<!doctype html><title>New shared tab</title>");
    } else {
      const [, id] = new RegExp(`^${MOCK_PATH}/([^/]+)$`).exec(path) ?? [];
      const html = id ? this.scopes.get(id)?.mock.html : undefined;
      if (html === undefined) res.writeHead(404).end(); else res.writeHead(200, MOCK_HEADERS).end(html);
    }
  }
}

export const browserServer = new BrowserServer();
