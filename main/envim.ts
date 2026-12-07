import * as Electron from "electron";

import { INotification } from "common/interface";
import { settingSchema } from "common/setting";

import { Emit } from "main/emit";
import { Connection } from "main/connection";
import { Setting } from "main/setting";

export class Envim {
  constructor() {
    Emit.on("app:init", this.onAppInit);
    Emit.on("app:setting", this.onAppSetting);
    Emit.on("app:theme:native", this.onAppThemeNative);
    Emit.on("app:form:preset:delete", this.onAppFormPresetDelete);
    Emit.on("neovim:command", this.onNeovimCommand);
    Emit.on("neovim:connect", this.onNeovimConnect);
    Emit.on("neovim:lua", this.onNeovimLua);
    Emit.on("neovim:theme", this.onNeovimTheme);
    process.on("uncaughtException", this.onError);
    process.on("unhandledRejection", this.onError);
    Electron.nativeTheme.on("updated", this.onAppThemeNative);
  }

  private onAppInit = () => {
    const setting = Setting.get();

    setting && Emit.send("app:setting", setting);
  }

  private onAppSetting = (input: unknown) => {
    return Setting.set(settingSchema.parse(input));
  }

  private onAppFormPresetDelete = (type: string, path: string, action?: string) => {
    if (action !== "delete") return;

    Setting.remove(type, path);
    this.onAppInit();
  }

  private onAppThemeNative = () => {
    const theme = this.onNeovimTheme();

    setTimeout(() => {
      Emit.share("neovim:command", `set background=${theme}`);
    }, 200);
  }

  private onNeovimCommand = (command: string) => {
    return Connection.active()?.emit.share("neovim:command", command);
  }

  private onNeovimConnect = (input: unknown, bookmark: string) => {
    Connection.connect(settingSchema.parse(input), bookmark);
  }

  private onNeovimLua = (name: string, args: unknown[]) => {
    return Connection.active()?.emit.share("neovim:lua", name, args);
  }

  private onNeovimTheme = (theme?: "dark" | "light") => {
    if (!theme) {
      theme = Electron.nativeTheme.shouldUseDarkColors ? "dark" : "light";
    }

    Electron.nativeTheme.themeSource = theme;
    Emit.update("app:theme", false, theme);

    return theme;
  }

  private onError = (e: unknown) => {
    Emit.send("app:notification", "", { source: "app", name: "Uncaught", kind: "error", detail: e instanceof Error ? e.stack || e.message : String(e) } satisfies INotification);
  }
}
