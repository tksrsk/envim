import { randomUUID } from "crypto";

import type * as McpTypes from "@modelcontextprotocol/client";

import { appEvents, browserEvents } from "envim/shared/common/events";
import type { INotification } from "envim/shared/common/types/app";
import { browserTabs } from "envim/browser/main/tabs";
import { browserScopes } from "envim/browser/main/tools/scopes";
import { McpAppTab, type McpAppContent } from "envim/mcp/main/apptab";
import type { McpUpstream } from "envim/mcp/main/upstream";
import { Emit } from "envim/shared/main/emit";
import { appState } from "envim/shared/main/state";
import type { IWorkspaceHandle } from "envim/shared/main/workspace";

const MCP_APP_MIME = "text/html;profile=mcp-app";
const UI_URI_PREFIX = "ui://";

export class McpAppService {
  private toolUiUris = new Map<string, { [toolName: string]: string }>();
  private readonly tabs = new Set<McpAppTab>();
  private order = 0;
  private opening: Promise<void> = Promise.resolve();
  private disposed = false;

  constructor(public readonly workspace: IWorkspaceHandle, public readonly client: (upstreamId: string) => McpTypes.Client) {}

  // Shows the app of a tool that was called through `scope`, if it has one. Newer calls have a higher order.
  async show(upstream: McpUpstream, scope: string, { name, arguments: input = {} }: McpTypes.CallToolRequest["params"], result: McpTypes.CallToolResult): Promise<void> {
    const order = ++this.order;
    const sessionId = browserScopes.tools(scope)?.sessionId;

    try {
      const resource = await this.getToolResource(upstream, name);
      if (!resource) return;

      const key = JSON.stringify([sessionId ?? scope, upstream.id, resource.uri]);
      const content = { title: `${upstream.name} / ${name}`, html: resource.text, input, result, order };
      // One at a time, so that two calls do not open two tabs.
      this.opening = this.opening.catch(() => {}).then(() => this.showTab(key, upstream.id, sessionId, content));
      await this.opening;
    } catch (error) {
      if (!this.disposed) this.notify(error);
    }
  }

  private async showTab(key: string, upstreamId: string, sessionId: string | undefined, content: McpAppContent): Promise<void> {
    if (this.disposed) return;

    const [tab] = [...this.tabs].filter(tab => tab.key === key && tab.showing).sort((left, right) => right.content.order - left.content.order);
    const current = appState.current();
    const reveal = !!sessionId && current.workspaceId === this.workspace.id && current.sessionId === sessionId;

    if (tab) {
      if (tab.content.order > content.order) return;
      tab.update(content);
      if (reveal) await Emit.share(browserEvents.request.tabSelect, "tab", tab.page.id, true);
      return;
    }

    const url = `about:blank#${randomUUID()}`;
    const page = await browserTabs.open(url, reveal).catch(error => {
      if (error.name !== "AbortError") throw error;
    });
    if (!page) return;
    if (this.disposed) return page.close();

    const opened = new McpAppTab(this, page, url, key, upstreamId, sessionId, content);
    this.tabs.add(opened);
    page.once("destroyed", () => this.tabs.delete(opened));
  }

  notify(error: unknown): void {
    Emit.send(appEvents.notice.notificationAdded, this.workspace.id, { source: "app", name: "MCP App", kind: "error", detail: error instanceof Error ? error.message : String(error) } satisfies INotification);
  }

  dispose(): void {
    this.disposed = true;
    for (const { page } of [...this.tabs]) page.close();
  }

  async getToolResource(
    upstream: McpUpstream,
    toolName: string,
  ): Promise<McpTypes.TextResourceContents | null> {
    let toolUiUris = this.toolUiUris.get(upstream.id);

    if (!toolUiUris) {
      toolUiUris = McpAppService.toolUiUrisFor((await upstream.client.listTools()).tools);
      this.toolUiUris.set(upstream.id, toolUiUris);
    }

    const uri = toolUiUris[toolName];

    return uri ? McpAppService.readAppResource(upstream, uri) : null;
  }

  onToolsChanged(upstreamId: string): void {
    this.toolUiUris.delete(upstreamId);
    this.sendListChanged(upstreamId, "sendToolListChanged");
  }

  onResourcesChanged(upstreamId: string): void {
    this.sendListChanged(upstreamId, "sendResourceListChanged");
  }

  private sendListChanged(upstreamId: string, kind: Parameters<McpAppTab["sendListChanged"]>[0]): void {
    for (const tab of this.tabs) if (tab.upstreamId === upstreamId) tab.sendListChanged(kind);
  }

  onUpstreamsChanged(upstreamIds: Iterable<string>): void {
    const active = new Set(upstreamIds);

    for (const upstreamId of this.toolUiUris.keys()) {
      if (!active.has(upstreamId)) {
        this.toolUiUris.delete(upstreamId);
      }
    }
  }

  private static toolUiUrisFor(tools: McpTypes.Tool[]): { [toolName: string]: string } {
    const uris: { [toolName: string]: string } = {};

    for (const tool of tools) {
      const ui = tool._meta?.ui as { resourceUri?: unknown } | undefined;
      const uri = ui?.resourceUri;

      if (typeof tool.name === "string" && typeof uri === "string" && uri.startsWith(UI_URI_PREFIX)) {
        uris[tool.name] = uri;
      }
    }

    return uris;
  }

  private static async readAppResource(upstream: McpUpstream, uri: string): Promise<McpTypes.TextResourceContents | null> {
    if (!uri.startsWith(UI_URI_PREFIX)) {
      return null;
    }

    const response = await upstream.client.readResource({ uri });
    const content = (response.contents || []).find(item =>
      item.uri === uri && item.mimeType === MCP_APP_MIME && ("text" in item || "blob" in item)
    );

    if (!content) {
      return null;
    }

    const text = "text" in content ? content.text : Buffer.from(content.blob, "base64").toString("utf8");

    return { uri, mimeType: MCP_APP_MIME, text };
  }
}
