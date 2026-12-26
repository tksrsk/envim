import * as McpAppBridge from "@modelcontextprotocol/ext-apps/app-bridge";
import type * as McpTypes from "@modelcontextprotocol/client";
import React from "react";
import { acpEvents, appEvents, mcpEvents, withId } from "envim/shared/common/events";
import { DialogComponent } from "envim/shared/renderer/dialog";
import { Anchor } from "@mantine/core";

import { IMcpApp } from "envim/shared/common/types/mcp";
import { INotification } from "envim/shared/common/types/app";

import { useWorkspace } from "envim/shared/renderer/workspace";

import { Emit } from "envim/shared/renderer/emit";

function notifyError(error: unknown) {
  Emit.share(appEvents.notice.notificationAdded, "", { source: "app", name: "MCP App", kind: "error", detail: error instanceof Error ? error.stack || error.message : String(error) } satisfies INotification);
}

const SANDBOX_PROXY_HTML = `<!doctype html>
<html>
  <body style="margin:0;overflow:hidden">
    <script>
      const inner = document.createElement("iframe");
      inner.style = "width:100vw;height:100vh;border:0";
      inner.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
      document.body.appendChild(inner);
      window.addEventListener("message", event => {
        if (event.source === window.parent) {
          if (event.data?.method === "ui/notifications/sandbox-resource-ready") {
            const { html, sandbox } = event.data.params || {};
            if (typeof sandbox === "string") inner.setAttribute("sandbox", sandbox);
            if (typeof html === "string") inner.srcdoc = html;
          } else {
            inner.contentWindow?.postMessage(event.data, "*");
          }
        } else if (event.source === inner.contentWindow) {
          window.parent.postMessage(event.data, "*");
        }
      });
    </script>
  </body>
</html>`;

function getHostContext(element: HTMLElement): McpAppBridge.McpUiHostContext {
  const computed = getComputedStyle(element);

  return {
    availableDisplayModes: ["inline", "fullscreen"],
    containerDimensions: { width: element.clientWidth, height: element.clientHeight },
    displayMode: element.closest(".mantine-Modal-content") ? "fullscreen" : "inline",
    platform: "desktop",
    theme: element.closest(".theme-light") ? "light" : "dark",
    styles: {
      variables: {
        "--color-background-primary": computed.getPropertyValue("--mantine-color-body"),
        "--color-background-secondary": computed.getPropertyValue("--mantine-color-gray-light"),
        "--color-border-primary": computed.getPropertyValue("--mantine-color-default-border"),
        "--color-text-primary": computed.getPropertyValue("--mantine-color-text"),
        "--color-text-secondary": computed.getPropertyValue("--mantine-color-dimmed"),
        "--color-text-info": computed.getPropertyValue("--mantine-color-blue-text"),
        "--color-text-danger": computed.getPropertyValue("--mantine-color-red-text"),
        "--color-text-success": computed.getPropertyValue("--mantine-color-green-text"),
        "--color-text-warning": computed.getPropertyValue("--mantine-color-yellow-text"),
        "--border-radius-sm": "4px",
      },
    },
  } as McpAppBridge.McpUiHostContext;
}

const modalStyles = {
  content: { height: "90vh", display: "flex", flexDirection: "column" as const },
  body: { flex: 1, minHeight: 0, padding: 4 },
};

const McpAppFrameComponent = React.memo(({ app, sessionId, onClose }: { app: IMcpApp; sessionId: string; onClose: () => void }) => {
  const { emit } = useWorkspace();
  const iframe = React.useRef<HTMLIFrameElement>(null);
  const sendQueue = React.useRef<Promise<void>>(Promise.resolve());
  const activeBridge = React.useRef<McpAppBridge.AppBridge | null>(null);
  const [bridge, setBridge] = React.useState<McpAppBridge.AppBridge | null>(null);

  const onLoad = React.useCallback(() => {
    const contentWindow = iframe.current?.contentWindow;

    if (!contentWindow) return;

    activeBridge.current?.close().catch(() => {});

    const nextBridge = new McpAppBridge.AppBridge(
      null,
      { name: "Envim", version: "1.0.0" },
      { serverResources: { listChanged: true }, serverTools: { listChanged: true }, message: {} },
      { hostContext: getHostContext(iframe.current!) }
    );
    activeBridge.current = nextBridge;
    nextBridge.oncalltool = params => emit.send(withId(mcpEvents.request.toolCall, app.upstreamId), params) as Promise<McpTypes.CallToolResult>;
    nextBridge.onlistresources = params => emit.send(withId(mcpEvents.request.resourceList, app.upstreamId), params) as Promise<McpTypes.ListResourcesResult>;
    nextBridge.onlistresourcetemplates = params => emit.send(withId(mcpEvents.request.resourceTemplateList, app.upstreamId), params) as Promise<McpTypes.ListResourceTemplatesResult>;
    nextBridge.onreadresource = params => emit.send(withId(mcpEvents.request.resourceRead, app.upstreamId), params) as Promise<McpTypes.ReadResourceResult>;
    nextBridge.onmessage = async (params: McpAppBridge.McpUiMessageRequest["params"]) => {
      const text = params.content.filter(c  => c.type === "text").map(c => c.text).join("\n");

      if (text) {
        if (!await emit.send(acpEvents.request.promptSend, sessionId, text, [], [])) return { isError: true };
        onClose();
      }

      return {};
    };
    nextBridge.oninitialized = () => activeBridge.current === nextBridge && setBridge(nextBridge);

    nextBridge.connect(new McpAppBridge.PostMessageTransport(contentWindow, contentWindow))
      .then(() => nextBridge.sendSandboxResourceReady({ html: app.resource.text }))
      .catch(notifyError);
  }, [app.resource.text, app.upstreamId, sessionId, onClose, emit]);

  React.useEffect(() => {
    const onMcpResourceChanged = (upstreamId: string) => upstreamId === app.upstreamId && activeBridge.current?.sendResourceListChanged();
    const onMcpToolChanged = (upstreamId: string) => upstreamId === app.upstreamId && activeBridge.current?.sendToolListChanged();

    emit.on(mcpEvents.notice.resourceChanged, onMcpResourceChanged);
    emit.on(mcpEvents.notice.toolChanged, onMcpToolChanged);

    return () => {
      emit.off(mcpEvents.notice.resourceChanged, onMcpResourceChanged);
      emit.off(mcpEvents.notice.toolChanged, onMcpToolChanged);
      const closingBridge = activeBridge.current;

      activeBridge.current = null;
      setBridge(current => current === closingBridge ? null : current);
      closingBridge?.close().catch(() => {});
    };
  }, [app.upstreamId, emit]);

  React.useEffect(() => {
    if (!bridge || !iframe.current) return;

    const updateHostContext = () => iframe.current && bridge.setHostContext(getHostContext(iframe.current));
    const resize = new ResizeObserver(updateHostContext);

    Emit.on(appEvents.notice.themeChanged, updateHostContext);
    resize.observe(iframe.current);

    return () => {
      Emit.off(appEvents.notice.themeChanged, updateHostContext);
      resize.disconnect();
    };
  }, [bridge]);

  React.useEffect(() => {
    if (!bridge) return;

    sendQueue.current = sendQueue.current
      .then(() => bridge.sendToolInput({ arguments: app.request.arguments || {} }))
      .then(() => bridge.sendToolResult(app.result))
      .catch(notifyError);
  }, [app.request, app.result, bridge]);

  return <iframe ref={iframe} onLoad={onLoad} sandbox="allow-scripts" srcDoc={SANDBOX_PROXY_HTML} />;
});

export function useMcpApps(sessionId?: string) {
  const [apps, setApps] = React.useState<(IMcpApp & { id: string })[]>([]);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const { emit } = useWorkspace();

  React.useEffect(() => {
    if (!sessionId) return;
    emit.on(mcpEvents.notice.appRendered, onMcpAppRendered);

    return () => {
      emit.off(mcpEvents.notice.appRendered, onMcpAppRendered);
    };
  }, [sessionId]);

  function onMcpAppRendered(app: IMcpApp) {
    setApps(apps => {
      const id = `${sessionId}_${app.upstreamId}_${app.resource.uri}`
      setActiveId(id);

      return [...apps.filter(app => app.id !== id), { ...app, id }];
    });
  };

  return { apps: sessionId ? apps.filter(a => a.id.startsWith(sessionId)) : [], activeId, setActiveId };
}

export function McpAppsComponent({ sessionId, apps, activeId, setActiveId }: ReturnType<typeof useMcpApps> & { sessionId: string }) {
  const onClose = React.useCallback(() => setActiveId(null), []);

  return apps.map(app => (
    <React.Fragment key={app.id}>
      <Anchor component="button" c="violet" fz="inherit" ta="left" truncate onClick={() => setActiveId(app.id)}>{`${app.server} / ${app.tool}`}</Anchor>
      <DialogComponent opened={activeId === app.id} onClose={onClose} size="90vw" title={`${app.server} / ${app.tool}`} centered keepMounted styles={modalStyles}>
        <McpAppFrameComponent app={app} sessionId={sessionId} onClose={onClose} />
      </DialogComponent>
    </React.Fragment>
  ));
}
