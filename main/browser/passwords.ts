import * as Electron from "electron";
import { join } from "path";
import { existsSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";

import type { IBrowserPassword, INotification } from "common/interface";
import { IFormRequest, schema } from "common/schema";

import { Bootstrap } from "main/bootstrap";
import { Emit } from "main/emit";
import { callPage } from "main/browser/preload";

interface Entry extends IBrowserPassword {
  password: string;
}

interface Store {
  entries: Entry[];
  never: string[];
}

interface Account {
  host: string;
  user: string;
  password: string;
}

const icon = "󰌆";

function hostOf(url: string) {
  const parsed = URL.parse(url);
  return parsed && /^https?:$/.test(parsed.protocol) ? parsed.host : "";
}

class PasswordStore {
  private store?: Store;
  private queue: Promise<void> = Promise.resolve();

  private get path() {
    return join(Electron.app.getPath("appData"), "envim-passwords.json");
  }

  private load(): Store {
    if (!this.store) {
      this.store = { entries: [], never: [] };
      try {
        if (existsSync(this.path)) this.store = { ...this.store, ...JSON.parse(readFileSync(this.path, "utf8")) };
      } catch (error) {
        this.error(error);
      }
    }
    return this.store!;
  }

  private save() {
    const json = JSON.stringify(this.load());
    const tmp = `${this.path}.tmp`;

    this.queue = this.queue
      .then(() => writeFile(tmp, json, { encoding: "utf8", mode: 0o600 }))
      .then(() => rename(tmp, this.path))
      .catch(error => this.error(error));
    Emit.send("browser:passwords", this.list());
    watchers.forEach(watcher => watcher.updateCount());
  }

  private error(error: unknown) {
    Emit.send("app:notification", "", { source: "app", name: "Passwords", kind: "error", detail: error instanceof Error ? error.message : String(error) } satisfies INotification);
  }

  available() {
    return Electron.safeStorage.isEncryptionAvailable();
  }

  list(): IBrowserPassword[] {
    return this.load().entries.map(({ host, user }) => ({ host, user }));
  }

  count(host: string) {
    return this.load().entries.filter(entry => entry.host === host).length;
  }

  get(host: string, user: string) {
    const entry = this.load().entries.find(entry => entry.host === host && entry.user === user);
    return entry && Electron.safeStorage.decryptString(Buffer.from(entry.password, "base64"));
  }

  set(host: string, user: string, password: string) {
    const store = this.load();
    const entry = { host, user, password: Electron.safeStorage.encryptString(password).toString("base64") };

    store.entries = [...store.entries.filter(item => item.host !== host || item.user !== user), entry]
      .sort((a, b) => a.host.localeCompare(b.host) || a.user.localeCompare(b.user));
    store.never = store.never.filter(item => item !== host);
    this.save();
  }

  remove(host: string, user: string) {
    const store = this.load();

    store.entries = store.entries.filter(item => item.host !== host || item.user !== user);
    this.save();
  }

  isNever(host: string) {
    return this.load().never.includes(host);
  }

  never(host: string) {
    const store = this.load();

    store.never = [...store.never.filter(item => item !== host), host];
    this.save();
  }
}

class PasswordWatcher {
  private lastUser?: { host: string; user: string };
  private pending?: Account;
  private account?: Account & { until: number; submit: boolean; userSubmitted?: boolean };
  private expire?: NodeJS.Timeout;
  private settle?: NodeJS.Timeout;

  constructor(private readonly page: Electron.WebContents, private readonly shared: () => boolean) {
    page.ipc.on("envim:password:submit", this.onSubmit);
    page.ipc.on("envim:password:fields", this.onFields);
    page.ipc.on("envim:password:menu", this.onMenu);
    page.ipc.on("envim:password:filled", this.onFilled);
    page.on("dom-ready", this.onReady);
    page.once("destroyed", () => this.clear());
  }

  fill(host: string, user: string, submit: boolean) {
    const password = passwords.get(host, user);
    if (password === undefined || this.page.isDestroyed()) return;

    this.account = { host: hostOf(this.page.getURL()), user, password, until: Date.now() + 60000, submit };
    void callPage(this.page, "fillPassword", { user, password }, true, submit).catch(() => {});
  }

  updateCount() {
    const host = hostOf(this.page.getURL());
    const count = host && !this.shared() ? passwords.count(host) : 0;

    void callPage(this.page, "setPasswordCount", count).catch(() => {});
  }

  private clear() {
    this.pending = undefined;
    clearTimeout(this.expire);
    clearTimeout(this.settle);
  }

  private onReady = () => {
    const { account } = this;

    this.updateCount();
    if (this.pending) void callPage(this.page, "watchPasswordFields").catch(() => {});
    if (account && account.until >= Date.now() && account.host === hostOf(this.page.getURL())) {
      void callPage(this.page, "fillPassword", { user: account.user, password: account.password }, false, account.submit).catch(() => {});
    }
  }

  private onSubmit = (_: Electron.IpcMainEvent, data: { user?: unknown; password?: unknown }) => {
    const host = hostOf(this.page.getURL());
    const user = typeof data?.user === "string" ? data.user : "";
    const password = typeof data?.password === "string" ? data.password : "";
    if (!host || this.shared() || !passwords.available()) return;

    if (!password) {
      if (user) this.lastUser = { host, user };
      return;
    }

    this.clear();
    this.account = undefined;
    this.pending = { host, user: user || (this.lastUser?.host === host ? this.lastUser.user : ""), password };
    this.expire = setTimeout(() => this.clear(), 30000);
  }

  private onFilled = (_: Electron.IpcMainEvent, field: unknown) => {
    const { account } = this;
    if (!account?.submit || this.shared()) return;
    if (field === "user") {
      if (account.userSubmitted) return;
      account.userSubmitted = true;
    }

    setTimeout(() => {
      if (this.page.isDestroyed()) return;
      this.page.focus();
      this.page.sendInputEvent({ type: "keyDown", keyCode: "Enter" });
      this.page.sendInputEvent({ type: "char", keyCode: "\r" });
      this.page.sendInputEvent({ type: "keyUp", keyCode: "Enter" });
    }, 100);
  }

  private onMenu = (_: Electron.IpcMainEvent, rect: { x?: unknown; y?: unknown; width?: unknown; height?: unknown }) => {
    const { x, y, width, height } = rect ?? {};
    const window = Bootstrap.win;
    if (![x, y, width, height].every(Number.isFinite) || !window || window.isDestroyed() || this.shared()) return;

    const scale = this.page.getZoomFactor() / window.webContents.getZoomFactor();
    Emit.send(`browser:password:menu:${this.page.id}`, { x: Number(x) * scale, y: Number(y) * scale, width: Number(width) * scale, height: Number(height) * scale });
  }

  private onFields = (_: Electron.IpcMainEvent, visible: unknown) => {
    const { pending } = this;
    if (!pending) return;

    clearTimeout(this.settle);
    if (visible === false) {
      this.settle = setTimeout(() => {
        this.clear();
        this.prompt(pending);
      }, 1000);
    }
  }

  private prompt({ host, user, password }: Account) {
    const saved = user ? passwords.get(host, user) : undefined;
    if (passwords.isNever(host) || saved === password) return;

    Emit.send("app:form:open", {
      title: `${icon} ${saved === undefined ? "Save" : "Update"} password`,
      url: this.page.getURL(),
      schema: schema.object({ user: schema.string("User"), password: schema.string("Password", { format: "password" }) }, ["user", "password"]),
      values: { user, password },
      actions: [
        { action: "save", name: "Save", color: "blue", font: "", submit: true },
        { action: "never", name: "Never for this site", color: "red", font: "" },
        { action: "close", name: "Not now", color: "gray", font: "" },
      ],
      reply: { event: "browser:password:form", via: "send", args: [host, undefined] },
    } satisfies IFormRequest);
  }
}

export const passwords = new PasswordStore();
const watchers = new Map<number, PasswordWatcher>();

export function watchPasswords(page: Electron.WebContents, shared: () => boolean) {
  const { id } = page;

  watchers.set(id, new PasswordWatcher(page, shared));
  page.once("destroyed", () => watchers.delete(id));
}

function openForm(host: string, user?: string) {
  Emit.send("app:form:open", {
    title: `${icon} Password`,
    url: host,
    schema: schema.object({ user: schema.string("User"), password: schema.string("Password", { format: "password" }) }, ["user", "password"]),
    values: { user: user ?? "", password: user !== undefined ? passwords.get(host, user) ?? "" : "" },
    actions: [
      { action: "save", name: "Save", color: "blue", font: "", submit: true },
      ...(user !== undefined ? [{ action: "delete", name: "Delete", color: "red", font: "" }] : []),
    ],
    reply: { event: "browser:password:form", via: "send", args: [host, user] },
  } satisfies IFormRequest);
}

Emit.on("browser:passwords:list", () => passwords.list());
Emit.on("browser:password:fill", (id: number, host: string, user: string, submit: boolean) => watchers.get(id)?.fill(host, user, !!submit));
Emit.on("browser:password:edit", (host: string, user?: string) => {
  if (!passwords.available()) throw new Error("Password encryption is not available on this system.");
  if (host) openForm(host, user);
});
Emit.on("browser:password:form", (host: string, user: string | undefined, action?: string, values?: { user: string; password: string }) => {
  if (action === "never") passwords.never(host);
  if (action === "delete" && user !== undefined) passwords.remove(host, user);
  if (action !== "save" || !values) return;

  if (user !== undefined && user !== values.user) passwords.remove(host, user);
  passwords.set(host, values.user, values.password);
});
