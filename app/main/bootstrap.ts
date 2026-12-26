import * as Electron from "electron";
import { join } from "path";
import { existsSync } from "fs";
import { lookup } from "mime-types";

import { appEvents, browserEvents, neovimEvents } from "envim/shared/common/events";
import { CursorOverlay } from "envim/navigation/main/overlay";
import { Emit } from "envim/shared/main/emit";
import { AppWindow } from "envim/shared/main/window";

export class Bootstrap {
  constructor() {
    if (process.platform === "linux") Electron.app.commandLine.appendSwitch("ozone-platform", "x11");
    Electron.Menu.setApplicationMenu(
      Electron.Menu.buildFromTemplate([
        { role: "editMenu", visible: true }
      ])
    );
    Electron.app.on("ready", this.onReady);
    Electron.app.on("activate", this.onActivate);
    Electron.app.on("window-all-closed", this.onQuit);
    Emit.on(appEvents.request.pointerClick, this.onAppPointerClick);
  }

  private onAppPointerClick = (x: number, y: number, leave?: boolean) => {
    const page = AppWindow.win?.webContents;
    if (!page || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const zoom = page.getZoomFactor();
    const point = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
    if (leave) page.sendInputEvent({ type: "mouseLeave", ...point });
    page.sendInputEvent({ type: "mouseMove", ...point });
    page.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
    page.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
  }

  private onReady = () => {
    this.create();
  }

  private onActivate = () => {
    this.create();
  }

  private onQuit = () => {
    delete(AppWindow.win);
    Electron.app.quit();
  }

  private create() {
    if (AppWindow.win) return;

    AppWindow.win = new Electron.BrowserWindow({
      icon: join(Electron.app.getAppPath(), "assets/envim-icon.png"),
      transparent: true,
      resizable: true,
      hasShadow: false,
      titleBarStyle: "hidden",
      titleBarOverlay: process.platform === "win32" ? { height: 34 } : true,
      webPreferences: {
        spellcheck: false,
        preload: join(__dirname, "../preload/index.js"),
      },
    });

    CursorOverlay.current = new CursorOverlay(AppWindow.win);
    AppWindow.win.maximize();
    AppWindow.win.loadFile(join(__dirname, "../renderer/index.html"));
    AppWindow.win.on("closed", this.onQuit);
    AppWindow.win.on("resize", () => AppWindow.win && Emit.update(appEvents.notice.windowResized, true, ...AppWindow.win.getSize() as [number, number]));
    AppWindow.win.on("leave-full-screen", () => AppWindow.win && Emit.send(appEvents.notice.windowResized, ...AppWindow.win.getSize() as [number, number]));
    AppWindow.win.once("ready-to-show", () => Emit.share(appEvents.request.themeSet));
    AppWindow.win.webContents.on("will-navigate", (e, url) => {
      e.preventDefault();

      if (url.startsWith("file://")) Emit.share(neovimEvents.internal.luaForward, "envim_open_file", [url]);
      if (/^https?:\/\//.test(url)) Emit.share(browserEvents.request.tabOpen, url);
    });
    Electron.session.defaultSession.protocol.handle("file", async (request) => {
      const filePath = decodeURIComponent(new URL(request.url).pathname);
      const path = process.platform === "win32" ? filePath.replace(/^\//, "") : filePath;

      if (existsSync(path)) {
        return Electron.net.fetch(request.url, { bypassCustomProtocolHandlers: true });
      }

      try {
        const data = await Emit.share(neovimEvents.internal.luaForward, "envim_read_blob", [filePath]) as string | undefined;
        if (typeof data === "string") {
          return new Response(new Uint8Array(Buffer.from(data, "base64")), { headers: { "Content-Type": lookup(filePath) || "application/octet-stream" } });
        }
      } catch {}

      return new Response(null, { status: 404 });
    });
  }
}
