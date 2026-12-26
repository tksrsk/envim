import * as Electron from "electron";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";

import { appEvents } from "envim/shared/common/events";
import { INotification } from "envim/shared/common/types/app";
import { presetKey } from "envim/shared/common/connectionuri";
import { ISetting, settingSchema } from "envim/shared/common/setting";

import { Emit } from "envim/shared/main/emit";
import { SettingSecrets } from "envim/shared/main/secrets";

export class Setting {
  private static item: ISetting;
  private static readonly secrets = new SettingSecrets;
  private static init: boolean = false;
  private static path: string = join(Electron.app.getPath("appData"), "envim.json");
  private static queue: Promise<void> = Promise.resolve();

  private static save() {
    const json = JSON.stringify(Setting.secrets.store(Setting.item));
    const tmp = `${Setting.path}.tmp`;

    const saving = Setting.queue
      .then(() => writeFile(tmp, json, { encoding: "utf8" }))
      .then(() => rename(tmp, Setting.path));

    Setting.queue = saving.catch(Setting.error);
    return saving;
  }

  private static error(error: unknown) {
    Emit.send(appEvents.notice.notificationAdded, "", { source: "app", name: "Settings", kind: "error", detail: error instanceof Error ? error.stack || error.message : String(error) } satisfies INotification);
  }

  /** Resolves once the file is written, with the settings at that time. The presets are sent only with app:setting:changed. */
  static async set(item: ISetting): Promise<Omit<ISetting, "presets">> {
    const { presets } = Setting.item || { presets: {} };

    Setting.init = true;
    Setting.secrets.changeCurrent(Setting.item, item);
    Setting.item = {
      ...item,
      presets: { ...presets, [presetKey(item.type, item.path)]: { ...item, presets: {} } },
    };

    await Setting.save();

    const { presets: _, ...saved } = Setting.item;
    return saved;
  }

  static remove(type: string, path: string) {
    const key = presetKey(type, path);

    delete(Setting.item.presets[key]);
    Setting.secrets.removePreset(key);

    Setting.save();
  }

  static get() {
    if (!Setting.init) {
      Setting.init = true;
      if (existsSync(Setting.path)) {
        try {
          const item: unknown = JSON.parse(readFileSync(Setting.path, "utf8"));
          Setting.item = Setting.secrets.load(item, settingSchema.parse(item));
        } catch (error) {
          Setting.error(error);
        }
      }
    }

    return Setting.item;
  }
}
