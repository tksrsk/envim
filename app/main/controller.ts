import * as Electron from "electron";

import { appEvents, neovimEvents } from "envim/shared/common/events";
import { INotification } from "envim/shared/common/types/app";
import { settingSchema } from "envim/shared/common/setting";

import { Emit } from "envim/shared/main/emit";
import { Connection } from "envim/neovim/main/connection";
import { Setting } from "envim/shared/main/setting";

export class AppController {
  constructor() {
    Emit.on(appEvents.request.windowInit, this.onAppWindowInit);
    Emit.on(appEvents.request.settingSave, this.onAppSettingSave);
    Emit.on(appEvents.internal.themeSync, this.onAppThemeSync);
    Emit.on(appEvents.request.presetReply, this.onAppPresetReply);
    Emit.on(neovimEvents.internal.commandForward, this.onNeovimCommandForward);
    Emit.on(neovimEvents.request.connectionOpen, this.onNeovimConnectionOpen);
    Emit.on(neovimEvents.internal.luaForward, this.onNeovimLuaForward);
    Emit.on(appEvents.request.themeSet, this.onAppThemeSet);
    process.on("uncaughtException", this.onError);
    process.on("unhandledRejection", this.onError);
    Electron.nativeTheme.on("updated", this.onAppThemeSync);
  }

  private onAppWindowInit = () => {
    const setting = Setting.get();

    setting && Emit.send(appEvents.notice.settingChanged, setting);
  }

  private onAppSettingSave = (input: unknown) => {
    return Setting.set(settingSchema.parse(input));
  }

  private onAppPresetReply = (type: string, path: string, action?: string) => {
    if (action !== "delete") return;

    Setting.remove(type, path);
    this.onAppWindowInit();
  }

  private onAppThemeSync = () => {
    const theme = this.onAppThemeSet();

    setTimeout(() => {
      Emit.share(neovimEvents.internal.commandForward, `set background=${theme}`);
    }, 200);
  }

  private onNeovimCommandForward = (command: string) => {
    return Connection.active()?.emit.share(neovimEvents.request.commandRun, command);
  }

  private onNeovimConnectionOpen = (input: unknown, bookmark?: string) => {
    Connection.connect(settingSchema.parse(input), bookmark as string);
  }

  private onNeovimLuaForward = (name: string, args?: unknown[]) => {
    return Connection.active()?.emit.share(neovimEvents.internal.luaCall, name, args);
  }

  private onAppThemeSet = (theme?: "dark" | "light") => {
    if (!theme) {
      theme = Electron.nativeTheme.shouldUseDarkColors ? "dark" : "light";
    }

    Electron.nativeTheme.themeSource = theme;
    Emit.update(appEvents.notice.themeChanged, false, theme);

    return theme;
  }

  private onError = (e: unknown) => {
    Emit.send(appEvents.notice.notificationAdded, "", { source: "app", name: "Uncaught", kind: "error", detail: e instanceof Error ? e.stack || e.message : String(e) } satisfies INotification);
  }
}
