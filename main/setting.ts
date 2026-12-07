import * as Electron from "electron";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";

import { INotification } from "common/interface";
import { ISetting, settingSchema } from "common/setting";

import { Emit } from "main/emit";

export class Setting {
  private static item: ISetting;
  private static init: boolean = false;
  private static path: string = join(Electron.app.getPath("appData"), "envim.json");
  private static queue: Promise<void> = Promise.resolve();

  private static save() {
    const json = JSON.stringify(Setting.item);
    const tmp = `${Setting.path}.tmp`;

    const saving = Setting.queue
      .then(() => writeFile(tmp, json, { encoding: "utf8" }))
      .then(() => rename(tmp, Setting.path));

    Setting.queue = saving.catch(Setting.error);
    return saving;
  }

  private static error(error: unknown) {
    Emit.send("app:notification", "", { source: "app", name: "Settings", kind: "error", detail: error instanceof Error ? error.stack || error.message : String(error) } satisfies INotification);
  }

  static set(item: ISetting) {
    const { presets } = Setting.item || { presets: {} };

    Setting.init = true;
    Setting.item = {
      ...item,
      presets: { ...presets, [`[${item.type}]:${item.path}`]: { ...item, presets: {} } },
    };

    return Setting.save();
  }

  static remove(type: string, path: string) {
    delete(Setting.item.presets[`[${type}]:${path}`]);

    Setting.save();
  }

  static get() {
    if (!Setting.init) {
      Setting.init = true;
      if (existsSync(Setting.path)) {
        try {
          const item: unknown = JSON.parse(readFileSync(Setting.path, "utf8"));
          Setting.item = settingSchema.parse(item);
        } catch (error) {
          Setting.error(error);
        }
      }
    }

    return Setting.item;
  }
}
