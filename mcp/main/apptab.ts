import * as Electron from "electron";
import type { CallToolResult, Transport } from "@modelcontextprotocol/client";
import { JSONRPCMessageSchema } from "@modelcontextprotocol/core";
import { AppBridge, type McpUiHostContext } from "@modelcontextprotocol/ext-apps/app-bridge";

import { acpEvents, browserEvents, onPageMessage } from "envim/shared/common/events";
import { callPage } from "envim/browser/main/pageclient";
import type { McpAppService } from "envim/mcp/main/appservice";

export interface McpAppContent {
  title: string;
  html: string;
  input: { [name: string]: unknown };
  result: CallToolResult;
  order: number;
}

function hostContext(): McpUiHostContext {
  return { theme: Electron.nativeTheme.shouldUseDarkColors ? "dark" : "light", displayMode: "fullscreen", platform: "desktop" };
}

// A browser tab that shows an app. Whatever page has exactly `url`, which no other page can know, is the app.
export class McpAppTab {
  private state: "preparing" | "ready" | "failed" = "preparing";
  private bridge?: AppBridge;

  constructor(
    private readonly service: McpAppService,
    public readonly page: Electron.WebContents,
    private readonly url: string,
    public readonly key: string,
    public readonly upstreamId: string,
    private readonly sessionId: string | undefined,
    public content: McpAppContent,
  ) {
    onPageMessage(page.ipc, browserEvents.page.appMessaged, (event, message) => {
      const { success, data } = JSONRPCMessageSchema.safeParse(message);
      if (success && event.senderFrame === page.mainFrame && this.showing) this.bridge?.transport?.onmessage?.(data);
    });
    // Another page in the frame of the app would be taken for the app. The frames inside it are its own matter.
    page.on("will-frame-navigate", event => {
      if (this.showing && !event.isMainFrame && event.url !== "about:srcdoc" && !event.frame?.parent?.parent) event.preventDefault();
    });
    page.on("did-finish-load", this.connect);
    page.on("did-navigate", this.disconnect);
    page.on("did-fail-load", () => this.showing || this.disconnect());
    page.once("destroyed", () => {
      this.disconnect();
      Electron.nativeTheme.off("updated", this.onThemeUpdated);
    });
    Electron.nativeTheme.on("updated", this.onThemeUpdated);
    this.connect();
  }

  // The page itself knows its address. That of the tab is already the next one while a navigation is pending.
  get showing(): boolean {
    return this.page.mainFrame.url === this.url;
  }

  update(content: McpAppContent): void {
    this.content = content;
    if (this.state === "failed") this.page.reload();
    else if (this.bridge) this.show(this.bridge);
    if (this.state === "ready") this.deliver();
  }

  sendListChanged(kind: "sendToolListChanged" | "sendResourceListChanged"): void {
    if (this.state === "ready") void this.bridge?.[kind]();
  }

  private onThemeUpdated = () => this.bridge?.setHostContext(hostContext());

  private disconnect = () => {
    void this.bridge?.close();
    this.bridge = undefined;
    this.state = "preparing";
  };

  private connect = () => {
    this.disconnect();
    if (!this.showing) return;

    const { service, page, sessionId, upstreamId } = this;
    const bridge = this.bridge = new AppBridge(null, { name: "Envim", version: "1.0.0" },
      { serverResources: { listChanged: true }, serverTools: { listChanged: true }, message: {} }, { hostContext: hostContext() });
    const transport: Transport = {
      start: async () => {},
      close: async () => transport.onclose?.(),
      send: message => callPage(page, "postApp", message).catch(error => this.fail(bridge, error)),
    };

    bridge.oncalltool = params => service.client(upstreamId).callTool(params);
    bridge.onlistresources = params => service.client(upstreamId).listResources(params);
    bridge.onlistresourcetemplates = params => service.client(upstreamId).listResourceTemplates(params);
    bridge.onreadresource = params => service.client(upstreamId).readResource(params);
    bridge.onmessage = async ({ content }) => {
      const text = content.filter(item => item.type === "text").map(item => item.text).join("\n");
      if (!text) return {};
      return sessionId && await service.workspace.emit.share(acpEvents.request.promptSend, sessionId, text) ? {} : { isError: true };
    };
    bridge.oninitialized = () => {
      this.state = "ready";
      this.deliver();
    };
    void bridge.connect(transport);
    this.show(bridge);
  };

  private show(bridge: AppBridge): void {
    callPage(this.page, "showApp", this.content.title, this.content.html).catch(error => this.fail(bridge, error));
  }

  // The page gets messages in the order they are sent, so nothing has to wait for the one before.
  private deliver(): void {
    void this.bridge?.sendToolInput({ arguments: this.content.input });
    void this.bridge?.sendToolResult(this.content.result);
  }

  // A navigation cuts off the answers of the page. It got the calls, or it is about to be replaced.
  private fail(bridge: AppBridge, error: unknown): void {
    if (bridge !== this.bridge || this.state === "failed" || this.page.isLoadingMainFrame()) return;
    this.state = "failed";
    this.service.notify(error);
  }
}
