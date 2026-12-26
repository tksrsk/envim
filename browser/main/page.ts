import { appEvents, browserEvents, withId } from "envim/shared/common/events";
import { normalShortcut } from "envim/navigation/common/normalkeys";
import * as Electron from "electron";
import { lookup } from "dns";

import { AppWindow } from "envim/shared/main/window";
import { IFormRequest, schema } from "envim/shared/common/schema";

import { Emit } from "envim/shared/main/emit";
import { Dialogs } from "envim/browser/main/tools/dialogs";

export class BrowserPage {
  private ignoreCertErrorHost: string[] = [];
  private devtoolWindow?: Electron.BrowserWindow;
  private login?: Function;
  private readonly id: number;
  private bypass = false;

  constructor(private webContents: Electron.WebContents, private readonly openTab: (url: string) => void,
    openPopup: (details: Electron.HandlerDetails) => Electron.WindowOpenHandlerResponse, private readonly onFocusNormal: () => void, private readonly owned: () => boolean) {
    this.id = webContents.id;
    Dialogs.track(webContents);
    webContents.setWindowOpenHandler(openPopup);
    webContents.on("devtools-open-url", this.onOpenUrl);
    webContents.on("login", this.onLogin);
    webContents.on("certificate-error", this.onCertError);
    webContents.on("will-prevent-unload", this.onUnload);
    webContents.on("context-menu", this.onContextMenu);
    webContents.on("before-input-event", this.onInput);
    webContents.once("destroyed", this.onDestroyed);
    Emit.on(withId(browserEvents.request.loginReply, this.id), this.onBrowserLoginReply);
    Emit.on(withId(browserEvents.request.certificateReply, this.id), this.onBrowserCertificateReply);
  }

  sendEscape() {
    this.bypass = true;
    this.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    this.bypass = false;
  }

  openDevtools() {
    if (!this.devtoolWindow || this.devtoolWindow.isDestroyed()) {
      this.devtoolWindow = new Electron.BrowserWindow();
      this.devtoolWindow.setMenu(null);
      this.webContents.setDevToolsWebContents(this.devtoolWindow.webContents);
      this.webContents.openDevTools({ mode: "detach" });
    }
  }

  private onDestroyed = () => {
    this.devtoolWindow?.destroy();
    Emit.off(withId(browserEvents.request.loginReply, this.id));
    Emit.off(withId(browserEvents.request.certificateReply, this.id));
  }

  private onOpenUrl = (_: Electron.Event, url: string) => {
    AppWindow.win?.focus();
    this.openTab(url);
  }

  private onLogin = (e: Electron.Event, _: Electron.AuthenticationResponseDetails, info: Electron.AuthInfo, callback: Function) => {
    e.preventDefault();
    this.login?.();
    this.login = callback;

    Emit.send(appEvents.notice.formRequested, {
      title: "󰌆 Sign in", message: [info.host, info.realm].filter(Boolean).join("\n"),
      schema: schema.object({ user: schema.string("User"), password: schema.string("Password", { format: "password" }) }, ["user"]),
      actions: [{ action: "login", name: "Sign in", color: "blue", font: "󰌆", submit: true }],
      reply: { event: withId(browserEvents.request.loginReply, this.id), via: "send" },
    } satisfies IFormRequest);
  }

  private onBrowserLoginReply = (action?: string, values?: { user: string; password?: string }) => {
    const login = this.login;

    this.login = undefined;
    action === "login" && values ? login?.(values.user, values.password ?? "") : login?.();
  }

  private onCertError = (e: Electron.Event, url: string, __: string, ___: Object, callback: Function) => {
    const { hostname } = new URL(url);

    if (this.ignoreCertErrorHost.indexOf(hostname) < 0) {
      lookup(hostname, 4, (e, address) => {
        if (e) return;
        if (["0.0.0.0", "127.0.0.1"].indexOf(address) >= 0) return this.onBrowserCertificateReply(hostname, url, "continue");

        Emit.send(appEvents.notice.formRequested, {
          title: " Certificate error", message: `Certificate error on "${hostname}".\nContinue?`,
          actions: [{ action: "continue", name: "Continue", color: "red", font: "", submit: true }],
          reply: { event: withId(browserEvents.request.certificateReply, this.id), via: "send", args: [hostname, url] },
        } satisfies IFormRequest);
      });
    } else {
      e.preventDefault();
      setImmediate(() => callback(true));
    }
  }

  private onBrowserCertificateReply = (hostname: string, url: string, action?: string) => {
    if (action !== "continue") return;

    this.ignoreCertErrorHost.push(hostname);
    this.webContents.loadURL(url);
  }

  private onUnload = (e: Electron.Event) => {
    if (Dialogs.leaveForAgent(this.webContents) || Electron.dialog.showMessageBoxSync({ message: "Leave this page?", buttons: ["Yes", "No"], defaultId: 0 }) === 0) e.preventDefault();
  }

  private onContextMenu = (_: Electron.Event, params: Electron.ContextMenuParams) => {
    const contents = params.selectionText || params.srcURL;

    if (params.srcURL === this.webContents.getURL()) {
      this.webContents.downloadURL(contents);
    } else if (contents) {
      this.openTab(contents);
    }
  }

  private onInput = (e: Electron.Event, input: Electron.Input) => {
    if (input.isComposing) return;
    const escape = !input.shift && !input.alt && !input.meta &&
      (input.control ? input.code === "BracketLeft" : input.key === "Escape");
    if (escape ? this.bypass || this.owned() : !normalShortcut({
      key: input.key, code: input.code, ctrlKey: input.control, shiftKey: input.shift, altKey: input.alt, metaKey: input.meta,
    })) return;
    e.preventDefault();
    if (input.type !== "keyDown" || input.isAutoRepeat) return;
    AppWindow.win?.webContents.focus();
    this.onFocusNormal();
  }
}
