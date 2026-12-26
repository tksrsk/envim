import { BaseWindow, BrowserWindow, WebContentsView } from "electron";
import { join } from "path";
import { navigationEvents, pageMessage, onPageMessage } from "envim/shared/common/events";
import type { IOverlayHint, IOverlayRect, IOverlayState, IPickRects } from "envim/shared/common/overlay";

export class CursorOverlay {
  static current: CursorOverlay;

  private readonly window: BaseWindow;
  private readonly view: WebContentsView;
  private readonly state: IOverlayState = { pick: null, cursor: null, hints: [], zoom: 1 };
  private ready = false;
  private pageHints: IOverlayHint[] = [];

  constructor(private host: BrowserWindow) {
    this.window = new BaseWindow({
      parent: host, ...host.getContentBounds(), frame: false, transparent: true,
      focusable: false, hasShadow: false, show: false, skipTaskbar: true,
    });
    this.window.setIgnoreMouseEvents(true);
    this.view = new WebContentsView({ webPreferences: {
      preload: join(__dirname, "../preload/overlay.js"), sandbox: true, contextIsolation: true,
      nodeIntegration: false, backgroundThrottling: false,
    } });
    this.view.setBackgroundColor("#00000000");
    this.window.contentView.addChildView(this.view);
    const page = this.view.webContents;
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", event => event.preventDefault());
    page.once("did-finish-load", () => {
      this.ready = true;
      this.layout();
    });
    this.window.once("closed", () => {
      if (!page.isDestroyed()) page.close();
    });
    host.once("closed", () => {
      if (!this.window.isDestroyed()) this.window.destroy();
    });
    host.on("move", this.layout);
    host.on("resize", this.layout);
    host.on("restore", this.layout);
    host.on("show", this.layout);
    host.on("focus", this.layout);
    host.on("blur", this.hide);
    host.on("hide", this.hide);
    host.on("minimize", this.hide);
    host.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) this.update({ pick: null, cursor: null, selection: null, hints: [] });
    });
    onPageMessage(host.webContents.ipc, navigationEvents.page.overlayUpdate, (event, patch) => {
      if (event.senderFrame === host.webContents.mainFrame) this.update(patch);
    });
    void page.loadURL("data:text/html,<meta charset=utf-8><body style='margin:0;overflow:hidden;pointer-events:none'>");
  }

  private hide = () => {
    if (!this.window.isDestroyed()) this.window.hide();
  };

  private layout = () => {
    if (this.host.isDestroyed() || this.window.isDestroyed()) return;
    const bounds = this.host.getContentBounds();
    this.window.setBounds(bounds);
    this.view.setBounds({ ...bounds, x: 0, y: 0 });
    this.update({});
  };

  pick(area?: IOverlayRect, rects?: IPickRects, zoom = 1) {
    this.update({ pick: area && rects && (rects.hover || rects.selected) ? { ...rects, area, zoom } : null });
  }

  hints(area: IOverlayRect, hints: IOverlayHint[]) {
    const zoom = this.host.webContents.getZoomFactor();
    this.pageHints = hints.map(({ x, y, label }) => ({ x: (area.x + x) / zoom, y: (area.y + y) / zoom, label }));
    this.update({});
  }

  private update(patch: Partial<IOverlayState>) {
    if (this.host.isDestroyed() || this.window.isDestroyed()) return;
    Object.assign(this.state, patch);
    if (!this.ready || this.view.webContents.isDestroyed()) return;
    if (!this.host.isFocused() || !this.host.isVisible() || this.host.isMinimized() ||
      (!this.state.cursor && !this.state.pick && !this.state.hints.length && !this.pageHints.length)) return this.hide();
    this.state.zoom = this.host.webContents.getZoomFactor();
    this.view.webContents.send(...pageMessage(navigationEvents.page.overlayChanged, { ...this.state, hints: [...this.state.hints, ...this.pageHints] }));
    if (!this.window.isVisible()) this.window.showInactive();
  }
}
