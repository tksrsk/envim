import type * as McpTypes from "@modelcontextprotocol/client";

export interface IMcpApp {
  upstreamId: string;
  server: string;
  tool: string;
  request: McpTypes.CallToolRequest["params"];
  resource: McpTypes.TextResourceContents;
  result: McpTypes.CallToolResult;
}
