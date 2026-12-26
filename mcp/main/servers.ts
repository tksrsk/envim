import * as AcpSDK from "@agentclientprotocol/sdk/unstable";

import type { IWorkspaceHandle } from "envim/shared/main/workspace";
import type { McpGateway } from "envim/mcp/main/gateway";
import { BROWSER_TOOLS_SERVER_NAME } from "envim/browser/main/tools";
import { Setting } from "envim/shared/main/setting";

type HttpMcpServer = Extract<AcpSDK.McpServer, { type: "http" }>;

export interface McpWorkspace extends IWorkspaceHandle {
  readonly mcpGateway: McpGateway;
}

export class McpServers {
  private static syncPromise: Promise<void> = Promise.resolve();

  static servers(workspace: McpWorkspace, initialize?: AcpSDK.InitializeResponse, browserScope?: string): Promise<AcpSDK.McpServer[]> {
    const operation = McpServers.syncPromise.then(() => McpServers.syncServers(workspace, initialize, browserScope));

    McpServers.syncPromise = operation.then(() => undefined, () => undefined);

    return operation;
  }

  private static async syncServers(workspace: McpWorkspace, initialize?: AcpSDK.InitializeResponse, browserScope?: string): Promise<AcpSDK.McpServer[]> {
    const servers = (Setting.get()?.acp?.mcpServers || [])
      .filter(mcp => mcp.enabled)
      .map(mcp => mcp.server);
    const browser = initialize?.agentCapabilities?.mcpCapabilities?.http ? browserScope : undefined;
    const httpServers = servers.filter(McpServers.isHttpServer);
    const gateway = workspace.mcpGateway;

    if (httpServers.length === 0 && !browser) {
      await gateway.upstreams.sync([]);
      gateway.app.onUpstreamsChanged([]);

      return servers;
    }

    const upstreams = await gateway.upstreams.sync(httpServers);
    gateway.app.onUpstreamsChanged([...upstreams.values()].map(upstream => upstream.id));
    let gatewayUrl: string;

    try {
      gatewayUrl = await gateway.start();
    } catch {
      return servers;
    }

    const viaGateway = (server: AcpSDK.McpServer): AcpSDK.McpServer | undefined => {
      const upstream = upstreams.get(server);

      if (!upstream) return undefined;

      const url = `${gatewayUrl}/mcp/${encodeURIComponent(upstream.id)}`;

      return { type: "http", name: server.name, url, headers: [] };
    };
    const browserMcp: HttpMcpServer[] = browser ? [{ type: "http", name: BROWSER_TOOLS_SERVER_NAME, url: `${gatewayUrl}/browser/${browser}`, headers: [] }] : [];

    return [...servers.map(server => viaGateway(server) ?? server), ...browserMcp];
  }

  private static isHttpServer(server: AcpSDK.McpServer): server is HttpMcpServer {
    return "type" in server && server.type === "http";
  }
}
