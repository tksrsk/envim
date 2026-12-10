import { createServer, IncomingMessage, ServerResponse } from "http";
import { AddressInfo } from "net";

import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { Server } from "@modelcontextprotocol/server";

import { Emit } from "main/emit";
import { appState } from "main/state";
import { BROWSER_TOOLS_SERVER_NAME, BrowserTools } from "main/browser/mcp/tools";
import { EMPTY_TAB_PATH, MOCK_HEADERS, MOCK_PATH } from "main/browser/mcp/preview";

const HOST = "127.0.0.1";
const MCP_PATH = "/mcp/browser";

export class BrowserServer {
  private readonly scopes = new Map<string, BrowserTools>();
  private port?: Promise<number>;

  constructor() {
    Emit.on("browser:share:toggle", (guestId: number, share: boolean) => this.tools(appState.get().workspaceId).toggle(guestId, share));
    Emit.on("browser:share", (workspaceId: string, guestId: number) => this.tools(workspaceId).toggle(guestId, true));
  }

  tools(workspaceId: string): BrowserTools {
    let tools = this.scopes.get(workspaceId);
    if (!tools) {
      tools = new BrowserTools(workspaceId, () => this.origin());
      this.scopes.set(workspaceId, tools);
    }
    return tools;
  }

  url(workspaceId: string): Promise<string> {
    this.tools(workspaceId);
    return this.origin().then(origin => `${origin}${MCP_PATH}/${workspaceId}`);
  }

  release(workspaceId: string): void {
    this.scopes.get(workspaceId)?.dispose();
    this.scopes.delete(workspaceId);
  }

  private origin(): Promise<string> {
    this.port ??= new Promise<number>((resolve, reject) => {
      const server = createServer((req, res) => this.onRequest(req, res).catch(() => res.headersSent || res.writeHead(500).end()));

      server.once("error", reject);
      server.listen(0, HOST, () => resolve((server.address() as AddressInfo).port)).unref();
    }).catch(error => {
      this.port = undefined;
      throw error;
    });

    return this.port.then(port => `http://${HOST}:${port}`);
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = req.url?.split("?")[0] ?? "";
    if (req.method === "GET" && path === EMPTY_TAB_PATH) {
      res.writeHead(200, MOCK_HEADERS).end("<!doctype html><title>New shared tab</title>");
      return;
    }
    const [, base, id] = /^(\/mock|\/mcp\/browser)\/([^/]+)$/.exec(path) ?? [];
    const tools = id ? this.scopes.get(id) : undefined;
    if (req.method === "GET" && base === MOCK_PATH) {
      const html = tools?.mock.html;
      if (html === undefined) res.writeHead(404).end(); else res.writeHead(200, MOCK_HEADERS).end(html);
      return;
    }

    if (req.headers.origin !== undefined || base !== MCP_PATH || !tools) {
      res.writeHead(404).end();
      return;
    }

    const server = new Server({ name: BROWSER_TOOLS_SERVER_NAME, version: "1.0.0" }, { capabilities: { tools: {} } });
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    tools.registerTools(server);
    res.on("close", () => void server.close());

    await server.connect(transport);
    await transport.handleRequest(req, res);
  }
}

export const browserServer = new BrowserServer();
