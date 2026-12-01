import React from "react";

import type { IWorkspaceBrowserState } from "common/interface";
import { Emit } from "renderer/utils/emit";

export function useBrowserWorkspace() {
  const [state, setState] = React.useState<IWorkspaceBrowserState>({ tabs: [] });
  React.useEffect(() => {
    let listening = true;
    let receivedUpdate = false;

    function onBrowserTabsChanged(value: IWorkspaceBrowserState) {
      receivedUpdate = true;
      setState(value);
    }

    Emit.on("browser:tabs:changed", onBrowserTabsChanged);
    void Emit.send<IWorkspaceBrowserState>("browser:tabs:get").then(value => {
      if (listening && !receivedUpdate && value) setState(value);
    });
    return () => {
      listening = false;
      Emit.off("browser:tabs:changed", onBrowserTabsChanged);
    };
  }, []);
  return { ...state, current: state.tabs.find(tab => tab.id === state.selected) };
}

export type BrowserWorkspace = ReturnType<typeof useBrowserWorkspace>;
