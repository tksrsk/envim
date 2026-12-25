import React from "react";
import { MantineProvider } from "@mantine/core";

import { WorkspaceProvider } from "renderer/context/workspace";
import { FocusProvider, type FocusLayers } from "renderer/context/focus";
import { useApp } from "renderer/context/app";

import { Emit } from "renderer/utils/emit";
import { theme } from "renderer/utils/theme";

import { CursorProvider } from "renderer/context/cursor";
import { NormalMode } from "renderer/components/normalMode";
import { appClick } from "renderer/normal/click";
import { installUiHints } from "renderer/components/uiHints";
import { SettingComponent } from "renderer/components/setting";
import { EnvimComponent } from "renderer/components/envim";
import { TablineComponent } from "renderer/components/tabline";
import { BrowserPaneComponent } from "renderer/components/browser/pane";
import { GroupTabsComponent, selectedTab } from "renderer/components/browser/shared";
import { FormHostComponent } from "renderer/components/form";

interface States {
  theme: "dark" | "light";
  window: { width: number; height: number; };
}

export function AppComponent() {
  const { workspaces, workspaceId, mode, browser, acp, grid: { col2X, row2Y, x2Col, y2Row }, updateApp } = useApp();
  const [state, setState] = React.useState<States>({ theme: "dark", window: { width: window.innerWidth, height: window.innerHeight } });
  const normal = React.useRef<HTMLInputElement>(null);
  const [dialogs, setDialogs] = React.useState<HTMLElement[]>([]);
  const layers = React.useRef<FocusLayers>({ normal, setDialogs }).current;
  const overlay = navigator.windowControlsOverlay;
  const [titlebar, setTitlebar] = React.useState(() => overlay?.getTitlebarAreaRect());
  const header = {
    height: Math.max(34, titlebar?.bottom ?? 0),
    paddingLeft: (titlebar?.left ?? 0) + 6,
    paddingRight: (titlebar?.width ? Math.max(0, window.innerWidth - titlebar.right) : 0) + 6,
  };
  const main = { width: state.window.width, height: Math.max(0, state.window.height - header.height) };
  const surface = { width: main.width - (workspaceId && acp.visible ? 400 : 0), height: main.height };
  const selection = selectedTab(browser);

  React.useEffect(() => {
    const hints = installUiHints({
      enterNormal: () => normal.current?.focus(),
      isNormal: () => document.activeElement === normal.current,
      click: point => appClick(point, layers),
    });
    return () => hints.dispose();
  }, []);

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
    browser.groups.length || updateApp(app => app.mode === "editor" ? app : { ...app, mode: "editor" });
  }, [browser.groups.length]);

  function onAppResize (width: number, height: number) {
    setState(state => ({ ...state, window: { width, height } }));
  }

  function onAppTheme (theme: "dark" | "light") {
    setState(state => ({ ...state, theme }));
  }

  return (
    <MantineProvider theme={theme} forceColorScheme={state.theme}>
      <div id="theme" className={`theme-${state.theme}`}>
        <CursorProvider>
          <FocusProvider layers={layers}>
            <NormalMode input={normal} dialogSlot={dialogs.at(-1)} />
            <TablineComponent {...header} theme={state.theme} />
            {workspaceId
              ? workspaces.map(({ id }) => id).sort().map(id => (
                <WorkspaceProvider key={id} active={id === workspaceId} workspaceId={id}>
                  <EnvimComponent main={main} />
                </WorkspaceProvider>
              ))
              : <SettingComponent {...main} />
            }
            {mode === "browser" && selection && (
              <div className="envim-row envim-workspace" style={{ position: "absolute", top: header.height, left: 0, ...surface }}>
                <div className="envim-row envim-surface envim-frame" style={{ width: col2X(x2Col(surface.width - 8)), height: row2Y(y2Row(surface.height - 8)), overflow: "hidden" }}>
                  {selection.group.tabs.length > 1
                    ? <GroupTabsComponent {...selection} />
                    : <BrowserPaneComponent key={selection.tab.id} {...selection} />}
                </div>
              </div>
            )}
            <FormHostComponent active emit={Emit} event="app:form:open" />
          </FocusProvider>
        </CursorProvider>
      </div>
    </MantineProvider>
  );
}
