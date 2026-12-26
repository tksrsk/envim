import React from "react";
import { MantineProvider } from "@mantine/core";

import { appEvents, browserEvents } from "envim/shared/common/events";
import { WorkspaceProvider } from "envim/shared/renderer/workspace";
import { NeovimWorkspaceProvider } from "envim/neovim/renderer/workspace";
import { FocusProvider, type FocusLayers } from "envim/navigation/renderer/focus";
import { useApp } from "envim/shared/renderer/appcontext";

import { Emit } from "envim/shared/renderer/emit";
import { theme } from "envim/app/renderer/theme";

import { CursorProvider } from "envim/navigation/renderer/cursor";
import { NormalModeComponent } from "envim/navigation/renderer/normalmode";
import { appClick } from "envim/navigation/renderer/click";
import { installUiHints } from "envim/navigation/renderer/uihints";
import { SettingComponent } from "envim/app/renderer/setting";
import { NeovimComponent } from "envim/neovim/renderer";
import { TablineComponent } from "envim/app/renderer/tabline";
import { BrowserPaneComponent } from "envim/browser/renderer/pane";
import { GroupTabsComponent, selectedTab } from "envim/browser/renderer/grouptabs";
import { DialogLayersContext } from "envim/shared/renderer/dialog";
import { FormHostComponent } from "envim/shared/renderer/form";

interface States {
  theme: "dark" | "light";
  window: { width: number; height: number; };
}

export function AppComponent() {
  const { workspaces, workspaceId, mode, browser, acp, grid: { col2X, row2Y, x2Col, y2Row }, updateApp } = useApp();
  const [state, setState] = React.useState<States>({ theme: "dark", window: { width: window.innerWidth, height: window.innerHeight } });
  const normal = React.useRef<HTMLInputElement>(null);
  const [dialogs, setDialogs] = React.useState<HTMLElement[]>([]);
  const layers = React.useRef<FocusLayers>({ normal }).current;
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
    Emit.on(appEvents.notice.windowResized, onAppWindowResized);
    Emit.on(appEvents.notice.themeChanged, onAppThemeChanged);
    Emit.on(browserEvents.notice.surfaceRevealed, () => updateApp(app => ({ ...app, mode: "browser" })));
  }, []);

  React.useEffect(() => {
    browser.groups.length || updateApp(app => app.mode === "editor" ? app : { ...app, mode: "editor" });
  }, [browser.groups.length]);

  function onAppWindowResized (width: number, height: number) {
    setState(state => ({ ...state, window: { width, height } }));
  }

  function onAppThemeChanged (theme: "dark" | "light") {
    setState(state => ({ ...state, theme }));
  }

  return (
    <MantineProvider theme={theme} forceColorScheme={state.theme}>
      <div id="theme" className={`theme-${state.theme}`}>
        <DialogLayersContext.Provider value={setDialogs}>
          <CursorProvider>
            <FocusProvider layers={layers}>
              <NormalModeComponent input={normal} dialogSlot={dialogs.at(-1)} />
              <TablineComponent {...header} theme={state.theme} />
              {workspaceId
                ? workspaces.map(({ id }) => id).sort().map(id => (
                  <WorkspaceProvider key={id} active={id === workspaceId} workspaceId={id}>
                    <NeovimWorkspaceProvider><NeovimComponent main={main} /></NeovimWorkspaceProvider>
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
              <FormHostComponent active emit={Emit} event={appEvents.notice.formRequested} />
            </FocusProvider>
          </CursorProvider>
        </DialogLayersContext.Provider>
      </div>
    </MantineProvider>
  );
}
