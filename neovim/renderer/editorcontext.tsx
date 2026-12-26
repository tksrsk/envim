import React from "react";

import { neovimEvents } from "envim/shared/common/events";
import { ISetting } from "envim/shared/common/setting";
import { ITab, IBuffer, IMode, IMenu } from "envim/shared/common/types/neovim";

import { useNeovimWorkspace } from "envim/neovim/renderer/workspace";
import { useApp } from "envim/shared/renderer/appcontext";

interface EditorContextType {
  busy: boolean;
  options: ISetting["options"];
  mode?: IMode;
  tabs: ITab[];
  bufs: IBuffer[];
  drag: "" | number;
  menus: IMenu[];
}

const EditorContext = React.createContext<EditorContextType>({
  busy: false,
  options: {},
  tabs: [],
  bufs: [],
  menus: [],
  drag: "",
});

export const useEditor = () => React.useContext(EditorContext);

export const EditorProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { emit } = useNeovimWorkspace();
  const { setting } = useApp();
  const [state, setState] = React.useState<EditorContextType>({
    busy: false,
    options: setting.options,
    tabs: [],
    bufs: [],
    menus: [],
    drag: "",
  });

  React.useEffect(() => {
    emit.on(neovimEvents.notice.busyChanged, onNeovimBusyChanged);
    emit.on(neovimEvents.notice.optionChanged, onNeovimOptionChanged);
    emit.on(neovimEvents.notice.modeChanged, onNeovimModeChanged);
    emit.on(neovimEvents.notice.tablineUpdated, onNeovimTablineUpdated);
    emit.on(neovimEvents.notice.menuUpdated, onNeovimMenuUpdated);
    emit.on(neovimEvents.local.dragChanged, onNeovimDragChanged);

    return () => {
      emit.off(neovimEvents.notice.busyChanged, onNeovimBusyChanged);
      emit.off(neovimEvents.notice.optionChanged, onNeovimOptionChanged);
      emit.off(neovimEvents.notice.modeChanged, onNeovimModeChanged);
      emit.off(neovimEvents.notice.tablineUpdated, onNeovimTablineUpdated);
      emit.off(neovimEvents.notice.menuUpdated, onNeovimMenuUpdated);
      emit.off(neovimEvents.local.dragChanged, onNeovimDragChanged);
    };
  }, []);

  function onNeovimBusyChanged (busy: boolean) {
    setState(state => ({ ...state, busy }));
  }

  function onNeovimOptionChanged(options: ISetting["options"]) {
    setState(state => ({ ...state, options: { ...state.options, ...options } }));
  }

  function onNeovimModeChanged (mode?: IMode) {
    setState(state => ({ ...state, mode }));
  }

  async function onNeovimTablineUpdated(tabs: ITab[], bufs: IBuffer[]) {
    setState(state => ({ ...state, tabs, bufs }));
  }

  function onNeovimMenuUpdated(menus: IMenu[]) {
    setState(state => ({ ...state, menus }));
  }

  function onNeovimDragChanged (drag: "" | number) {
    setState(state => ({ ...state, drag }));
  }

  return (
    <EditorContext.Provider value={state}>
      {children}
    </EditorContext.Provider>
  );
};
