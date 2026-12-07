import React from "react";
import { MantineProvider } from "@mantine/core";

import { WorkspaceProvider } from "renderer/context/workspace";
import { FocusProvider } from "renderer/context/focus";
import { useApp } from "renderer/context/app";

import { Emit } from "renderer/utils/emit";
import { theme } from "renderer/utils/theme";

import { SettingComponent } from "renderer/components/setting";
import { EnvimComponent } from "renderer/components/envim";
import { TablineComponent } from "renderer/components/tabline";
import { BrowserPaneComponent } from "renderer/components/browser/pane";
import { SharedTabsComponent, browserView } from "renderer/components/browser/shared";
import { FormHostComponent } from "renderer/components/form";

interface States {
  theme: "dark" | "light";
  window: { width: number; height: number; };
}

export function AppComponent() {
  const { workspaces, workspaceId, mode, browser, browserGroup, browserFocus, acp, grid: { col2X, row2Y, x2Col, y2Row }, updateApp } = useApp();
  const [state, setState] = React.useState<States>({ theme: "dark", window: { width: window.innerWidth, height: window.innerHeight } });
  const overlay = navigator.windowControlsOverlay;
  const [titlebar, setTitlebar] = React.useState(() => overlay?.getTitlebarAreaRect());
  const header = {
    height: Math.max(34, titlebar?.bottom ?? 0),
    paddingLeft: (titlebar?.left ?? 0) + 6,
    paddingRight: (titlebar?.width ? Math.max(0, window.innerWidth - titlebar.right) : 0) + 6,
  };
  const main = { width: state.window.width, height: Math.max(0, state.window.height - header.height) };
  const surface = { width: main.width - (workspaceId && acp.visible ? 400 : 0), height: main.height };
  const { tabs, selected } = browser;
  const view = browserView(browser, browserGroup, browserFocus);

  React.useEffect(() => {
    if (!overlay) return;

    const updateTitlebar = () => setTitlebar(overlay.getTitlebarAreaRect());
    overlay.addEventListener("geometrychange", updateTitlebar);
    updateTitlebar();
    return () => overlay.removeEventListener("geometrychange", updateTitlebar);
  }, [overlay]);

  React.useEffect(() => {
    document.fonts.load("10px Regular").then();
    document.fonts.load("10px Bold").then();
    document.fonts.load("10px Alt").then();
    document.fonts.load("10px Alt Bold").then();
    document.fonts.load("10px Icon").then();
    document.fonts.load("10px Git").then();
    Emit.on("app:resize", onAppResize);
    Emit.on("app:theme", onAppTheme);
    Emit.on("browser:surface:show", () => updateApp(app => ({ ...app, mode: "browser" })));
    Emit.on("console:log", console.log);
  }, []);

  React.useEffect(() => {
    updateApp(app => app.browserGroup === undefined || app.browser.tabs.find(tab => tab.id === selected)?.owner === app.browserGroup ? app : { ...app, browserGroup: undefined });
  }, [selected]);

  React.useEffect(() => {
    if (view.tab && view.tab.id !== selected) void Emit.send("browser:tabs:select", view.tab.id);
  }, [view.tab?.id]);

  React.useEffect(() => {
    tabs.length || updateApp(app => app.mode === "editor" ? app : { ...app, mode: "editor" });
  }, [tabs.length]);

  function onAppResize (width: number, height: number) {
    setState(state => ({ ...state, window: { width, height } }));
  }

  function onAppTheme (theme: "dark" | "light") {
    setState(state => ({ ...state, theme }));
  }

  return (
    <MantineProvider theme={theme} forceColorScheme={state.theme}>
      <div id="theme" className={`theme-${state.theme}`}>
        <FocusProvider>
          <TablineComponent {...header} theme={state.theme} />
          {workspaceId
            ? Object.keys(workspaces).sort().map(id => (
              <WorkspaceProvider key={id} active={id === workspaceId} workspaceId={id}>
                <EnvimComponent main={main} />
              </WorkspaceProvider>
            ))
            : <SettingComponent {...main} />
          }
          {mode === "browser" && (view.group !== undefined || view.tab) && (
            <div className="envim-row envim-workspace" style={{ position: "absolute", top: header.height, left: 0, ...surface }}>
              <div className="envim-row envim-surface envim-frame" style={{ width: col2X(x2Col(surface.width - 8)), height: row2Y(y2Row(surface.height - 8)), overflow: "hidden" }}>
                {view.group !== undefined
                  ? <SharedTabsComponent group={view.group} tab={view.tab} />
                  : view.tab && <BrowserPaneComponent key={view.tab.id} tab={view.tab} />}
              </div>
            </div>
          )}
          <FormHostComponent active emit={Emit} event="app:form:open" />
        </FocusProvider>
      </div>
    </MantineProvider>
  );
}
