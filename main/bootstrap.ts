import * as Electron from "electron";
import { join } from "path";
import { existsSync } from "fs";
import { lookup } from "mime-types";

import { CursorOverlay } from "main/overlay";
import { Emit } from "main/emit";

export class Bootstrap {
  static overlay: CursorOverlay;
  static win?: Electron.BrowserWindow;

  constructor() {
    if (process.platform === "linux") Electron.app.commandLine.appendSwitch("ozone-platform", "x11");
    Electron.Menu.setApplicationMenu(
      Electron.Menu.buildFromTemplate([
        { role: "editMenu", visible: true }
      ])
    );
    Electron.app.commandLine.appendSwitch("remote-debugging-port", "8315");
    Electron.app.on("ready", this.onReady);
    Electron.app.on("activate", this.onActivate);
    Electron.app.on("window-all-closed", this.onQuit);
    Emit.on("app:click", this.onAppClick);
  }

  // x / y are window CSS px; sendInputEvent takes DIP.
  private onAppClick = (x: number, y: number, leave?: boolean) => {
    const page = Bootstrap.win?.webContents;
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
    delete(Bootstrap.win);
    Electron.app.quit();
  }

  private create() {
    if (Bootstrap.win) return;

    Bootstrap.win = new Electron.BrowserWindow({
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

    Bootstrap.overlay = new CursorOverlay(Bootstrap.win);
    Bootstrap.win.maximize();
    Bootstrap.win.loadFile(join(__dirname, "../renderer/index.html"));
    Bootstrap.win.on("closed", this.onQuit);
    Bootstrap.win.on("resize", () => Bootstrap.win && Emit.update("app:resize", true, ...Bootstrap.win.getSize()));
    Bootstrap.win.on("leave-full-screen", () => Bootstrap.win && Emit.send("app:resize", ...Bootstrap.win.getSize()));
    Bootstrap.win.once("ready-to-show", () => Emit.share("neovim:theme"));
    Bootstrap.win.webContents.on("will-navigate", (e, url) => {
      e.preventDefault();

      if (url.startsWith("file://")) Emit.share("neovim:lua", "envim_open_file", [url]);
      if (/^https?:\/\//.test(url)) Emit.share("browser:open", url);
    });
    Electron.session.defaultSession.protocol.handle("file", async (request) => {
      const filePath = decodeURIComponent(new URL(request.url).pathname);
      const path = process.platform === "win32" ? filePath.replace(/^\//, "") : filePath;

      if (existsSync(path)) {
        return Electron.net.fetch(request.url, { bypassCustomProtocolHandlers: true });
      }

      try {
        const data = await Emit.share("neovim:lua", "envim_read_blob", [filePath]) as string | undefined;
        if (typeof data === "string") {
          return new Response(new Uint8Array(Buffer.from(data, "base64")), { headers: { "Content-Type": lookup(filePath) || "application/octet-stream" } });
        }
      } catch {}

      return new Response(null, { status: 404 });
    });
  }
}
