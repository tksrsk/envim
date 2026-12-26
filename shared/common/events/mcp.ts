import type * as McpTypes from "@modelcontextprotocol/client";

import type { IMcpApp } from "envim/shared/common/types/mcp";

import { workspaceNotice, workspaceRequestWithId } from "envim/shared/common/events/define";

export const mcpEvents = {
  // The id is the id of the upstream server.
  request: {
    resourceRead: workspaceRequestWithId<[params: McpTypes.ReadResourceRequest["params"]], McpTypes.ReadResourceResult>("mcp:resource:read"),
    resourceTemplateList: workspaceRequestWithId<[params?: McpTypes.ListResourceTemplatesRequest["params"]], McpTypes.ListResourceTemplatesResult>("mcp:resource-template:list"),
    resourceList: workspaceRequestWithId<[params?: McpTypes.ListResourcesRequest["params"]], McpTypes.ListResourcesResult>("mcp:resource:list"),
    toolCall: workspaceRequestWithId<[params: McpTypes.CallToolRequest["params"]], McpTypes.CallToolResult>("mcp:tool:call"),
  },
  notice: {
    toolChanged: workspaceNotice<[upstreamId: string]>("mcp:tool:changed"),
    resourceChanged: workspaceNotice<[upstreamId: string]>("mcp:resource:changed"),
    appRendered: workspaceNotice<[app: IMcpApp]>("mcp:app:rendered"),
  },
};
