import React from "react";

import { appEvents, neovimEvents } from "envim/shared/common/events";
import type { INotification, IAppState } from "envim/shared/common/types/app";
import type { IAcpRegistryAgent } from "envim/shared/common/types/acp";
import { ISetting, settingSchema } from "envim/shared/common/setting";
import { Emit } from "envim/shared/renderer/emit";

interface AcpState {
  visible: boolean;
  registry?: IAcpRegistryAgent[];
  // The subagent whose conversation the panel shows. Only the panel of the workspace that is shown writes it.
  viewingId?: string;
}

interface ScreenState {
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

type UpdateApp = (update: (current: ScreenState) => ScreenState) => boolean;

interface AppContextType extends ScreenState, Readonly<IAppState> {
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
  const [app, setApp] = React.useState<ScreenState>(() => ({ setting: settingSchema.parse({ font: { scale: window.devicePixelRatio } }), mode: "editor", acp: { visible: false }, notifications: [], notificationOpen: false, history: false, cwd: "" }));
  const [state, setState] = React.useState<IAppState>({ workspaceId: "", workspaces: [], browser: { groups: [] } });
  const current = React.useRef(app);
  const saves = React.useRef(0);

  const receive = React.useCallback((next: ScreenState) => {
    current.current = next;
    setApp(next);
  }, []);

  React.useEffect(() => {
    const onAppSettingChanged = (setting: ISetting) => receive({ ...current.current, setting });
    Emit.on(appEvents.notice.settingChanged, onAppSettingChanged);
    Emit.on(appEvents.notice.stateChanged, setState);
    Emit.send(appEvents.request.windowInit);
    return () => {
      Emit.off(appEvents.notice.settingChanged, onAppSettingChanged);
      Emit.off(appEvents.notice.stateChanged, setState);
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
    const save = ++saves.current;
    void Emit.send(appEvents.request.settingSave, parsed.data).then(saved => {
      // A failed save answers undefined, and main keeps the value too. Only the last change settles what is shown.
      if (!saved || save !== saves.current) return;
      const { setting } = current.current;
      const settled = { ...saved, presets: setting.presets };
      if (JSON.stringify(settled) !== JSON.stringify(setting)) receive({ ...current.current, setting: settled });
    });
    return true;
  }, [receive]);

  const connect = React.useCallback((setting: ISetting, bookmark?: string) => {
    Emit.send(neovimEvents.request.connectionOpen, setting, bookmark);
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
