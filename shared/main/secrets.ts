import * as Electron from "electron";

import { hasCredentials, presetKey, stripCredentials, uniqueName } from "envim/shared/common/connectionuri";
import type { ISetting } from "envim/shared/common/setting";

type Connection = Pick<ISetting, "type" | "path">;

// An encrypted URI from the file. It stays in main, and is written again as it is.
interface RetainedSecret {
  owner: "current" | "preset";
  presetKey?: string;
  ciphertext: string;
  readable: boolean;
}

/** Keeps the credentials of SSH connections encrypted in envim.json. In memory the settings have the whole URI. */
export class SettingSecrets {
  private retained: RetainedSecret[] = [];

  /** Puts the encrypted URIs back into the settings that were read from the file. */
  load(raw: unknown, setting: ISetting): ISetting {
    const stored = raw as { secret?: unknown; presets?: Record<string, { secret?: unknown } | undefined> };
    const current: ISetting = { ...setting, ...this.open("current", setting, stored.secret) };
    const currentKey = presetKey(current.type, current.path);
    const presets: ISetting["presets"] = {};

    for (const [storedKey, item] of Object.entries(setting.presets)) {
      const preset = { ...item, ...this.open("preset", item, stored.presets?.[storedKey]?.secret) };
      const key = presetKey(preset.type, preset.path);
      presets[key] = key in presets && key === currentKey ? { ...current, presets: {} } : preset;
    }

    return { ...current, presets };
  }

  /** The settings as they are written, without any credentials in plain text. */
  store(setting: ISetting) {
    for (const preset of Object.values(setting.presets)) this.seal("preset", preset, setting);
    this.seal("current", setting, setting);

    const secret = this.retained.find(({ owner }) => owner === "current")?.ciphertext;
    const currentKey = presetKey(setting.type, setting.path);
    const entries = Object.entries(setting.presets).map(([key, preset]) => {
      const path = stripCredentials(preset.path);
      const secrets = this.retained.filter(secret => secret.presetKey === key).map(({ ciphertext }) => ciphertext);
      return { key, preset, path, secrets, group: presetKey(preset.type, path), dropped: !secrets.length && hasCredentials(preset.path) };
    });

    const kept = entries.filter(entry => {
      const group = entries.filter(({ group }) => group === entry.group);
      if (entry.secrets.length || !group.some(({ dropped }) => dropped)) return true;
      // Credentials that cannot be saved leave one preset for each destination, unless an encrypted one stands for it.
      if (group.some(({ secrets }) => secrets.length)) return !entry.dropped;
      return entry === (group.find(({ key }) => key === currentKey) ?? group.at(-1));
    });

    const used = new Set<string>();
    const presets = Object.fromEntries(kept.flatMap(({ preset, path, secrets, group }) =>
      (secrets.length ? secrets : [undefined]).map(secret =>
        [uniqueName(group, used, count => ` #${count}`), { ...preset, path, ...(secret && { secret }), presets: {} }])));

    return { ...setting, path: stripCredentials(setting.path), ...(secret && { secret }), presets };
  }

  /** The current settings point to another connection, so they take the secret of its preset, if there is one. */
  changeCurrent(previous: Connection | undefined, next: Connection) {
    if (previous?.type === next.type && previous.path === next.path) return;

    const key = presetKey(next.type, next.path);
    const preset = this.retained.find(secret => secret.presetKey === key);
    this.retained = this.retained.filter(({ owner }) => owner !== "current");
    if (preset) this.retained.push({ owner: "current", ciphertext: preset.ciphertext, readable: preset.readable });
  }

  removePreset(key: string) {
    this.retained = this.retained.filter(secret => secret.presetKey !== key);
  }

  private open(owner: RetainedSecret["owner"], { type, path }: Connection, ciphertext: unknown): Connection {
    if (typeof ciphertext !== "string" || !ciphertext) return { type, path };

    const uri = this.decrypt(ciphertext);
    const opened = { type, path: uri ?? stripCredentials(path) };
    const secret: RetainedSecret = {
      owner, ciphertext, readable: uri !== undefined,
      ...(owner === "preset" && { presetKey: presetKey(opened.type, opened.path) }),
    };
    const known = this.retained.some(item => item.owner === owner && item.presetKey === secret.presetKey && item.ciphertext === ciphertext);
    if (!known) this.retained.push(secret);
    return opened;
  }

  // Encrypts the URI of a connection that has no secret yet, when the system can keep it.
  private seal(owner: RetainedSecret["owner"], { type, path }: Connection, current: Connection) {
    const key = presetKey(type, path);
    if (!hasCredentials(path) || this.retained.some(secret => owner === "current" ? secret.owner === owner : secret.presetKey === key)) return;

    // The URI follows the type in the key of a preset.
    const uriOf = (secret: RetainedSecret) => secret.presetKey ? secret.presetKey.slice(secret.presetKey.indexOf("]:") + 2) : current.path;
    const same = this.retained.find(secret => secret.readable && uriOf(secret) === path);
    const ciphertext = same?.ciphertext ?? this.encrypt(path);
    if (!ciphertext) return;

    if (!same) this.discardUnreadable(presetKey(type, stripCredentials(path)), presetKey(current.type, current.path));
    this.retained.push({ owner, ciphertext, readable: true, ...(owner === "preset" && { presetKey: key }) });
  }

  // New credentials replace the ones of the same destination that cannot be read. `ssh://` alone does not tell the destination.
  private discardUnreadable(key: string, currentKey: string) {
    if (key.endsWith("]:ssh://")) return;
    this.retained = this.retained.filter(secret => secret.readable || (secret.presetKey ?? currentKey) !== key);
  }

  private encrypt(text: string) {
    try {
      if (!this.available()) return;
      return Electron.safeStorage.encryptString(text).toString("base64");
    } catch {
      return; // Saved without the credentials, like where encryption is not available.
    }
  }

  private decrypt(ciphertext: string) {
    try {
      return Electron.safeStorage.decryptString(Buffer.from(ciphertext, "base64"));
    } catch {
      return; // The value stays in the file, and may be readable the next time.
    }
  }

  // On Linux without a keyring, Electron encrypts with a fixed key that anyone can read.
  private available() {
    if (!Electron.safeStorage.isEncryptionAvailable()) return false;
    return process.platform !== "linux" || !["basic_text", "unknown"].includes(Electron.safeStorage.getSelectedStorageBackend());
  }
}
