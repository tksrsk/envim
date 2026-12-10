import React from "react";

import type { INotification, IAcpRegistryAgent, IAppState } from "common/interface";
import { ISetting, settingSchema } from "common/setting";
import { Emit } from "renderer/utils/emit";

interface AcpState {
  visible: boolean;
  registry?: IAcpRegistryAgent[];
}

interface AppState {
  setting: ISetting;
  mode: "editor" | "browser";
  acp: AcpState;
  notifications: (INotification & { workspaceId: string })[];
  notificationOpen: boolean;
  history: boolean;
  cwd: string;
  tabSlot?: HTMLElement;
  menuSlot?: HTMLElement;
  debugFilter?: RegExp;
}

type UpdateApp = (update: (current: AppState) => AppState) => boolean;

interface AppContextType extends AppState, Readonly<IAppState> {
  sessionId?: string;
  grid: ReturnType<typeof gridSize>;
  updateApp: UpdateApp;
  connect: (setting: ISetting, bookmark?: string) => void;
}

function gridSize({ width, height }: Pick<ISetting["font"], "width" | "height">) {
  return {
    y2Row: (y: number) => Math.trunc(y / height),
    x2Col: (x: number) => Math.trunc(x / width),
    row2Y: (row: number) => row * height,
    col2X: (col: number) => col * width,
  };
}

const AppContext = React.createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [app, setApp] = React.useState<AppState>(() => ({ setting: settingSchema.parse({ font: { scale: window.devicePixelRatio } }), mode: "editor", acp: { visible: false }, notifications: [], notificationOpen: false, history: false, cwd: "" }));
  const [state, setState] = React.useState<IAppState>({ workspaceId: "", workspaces: [], browser: { groups: [] } });
  const current = React.useRef(app);

  const receive = React.useCallback((next: AppState) => {
    current.current = next;
    setApp(next);
  }, []);

  React.useEffect(() => {
    const onSetting = (setting: ISetting) => receive({ ...current.current, setting });
    Emit.on("app:setting", onSetting);
    Emit.on("app:state", setState);
    Emit.send("app:init");
    return () => {
      Emit.off("app:setting", onSetting);
      Emit.off("app:state", setState);
    };
  }, [receive]);

  const updateApp = React.useCallback<UpdateApp>(update => {
    const previous = current.current;
    const next = update(previous);
    if (next === previous) return false;
    if (next.setting === previous.setting) {
      receive(next);
      return true;
    }

    const parsed = settingSchema.safeParse(next.setting);
    if (!parsed.success) {
      return false;
    }

    receive({ ...next, setting: parsed.data });
    Emit.send("app:setting", parsed.data);
    return true;
  }, [receive]);

  const connect = React.useCallback((setting: ISetting, bookmark?: string) => {
    Emit.send("neovim:connect", setting, bookmark);
  }, []);

  const { width, height } = app.setting.font;
  const grid = React.useMemo(() => gridSize({ width, height }), [width, height]);
  const value = React.useMemo(() => {
    const sessionId = state.workspaces.find(workspace => workspace.id === state.workspaceId)?.acp?.sessionId;
    return { ...app, ...state, sessionId, grid, updateApp, connect };
  }, [app, state, grid, updateApp, connect]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = React.useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProvider");
  return context;
}
