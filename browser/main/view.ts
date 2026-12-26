import * as Electron from "electron";
import { randomUUID } from "node:crypto";

import { browserEvents, withId } from "envim/shared/common/events";
import { CursorOverlay } from "envim/navigation/main/overlay";
import { AppWindow } from "envim/shared/main/window";
import { Emit } from "envim/shared/main/emit";
import { appState } from "envim/shared/main/state";
import { callPage } from "envim/browser/main/pageclient";
import type { BrowserOwner, Tab } from "envim/browser/main/tabs";

interface ViewOwner {
  selectedTab(): Tab | undefined;
  tab(id: number): Tab | undefined;
}

// Whether the agent session on screen is the one that owns the tab.
export function controls(owner: BrowserOwner): boolean {
  const { workspaceId, sessionId } = appState.current();
  return owner.workspaceId === workspaceId && owner.sessionId === sessionId;
}

// The area of the window that shows a tab, the shield over a shared tab, and picking elements in it.
export class BrowserView {
  visible?: Tab;
  private inputShield?: Electron.WebContentsView;
  private bounds?: Electron.Rectangle;
  private boundsTabId?: number;

  constructor(private readonly owner: ViewOwner) {}

  onBrowserBoundsUpdate = (bounds: Electron.Rectangle | null, tabId?: number) => {
    this.boundsTabId = tabId;
    this.bounds = bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) &&
      bounds.width > 0 && bounds.height > 0 ? bounds : undefined;
    this.updateVisibility();
  };

  updateVisibility(): void {
    const window = AppWindow.win;
    const tab = this.bounds && this.owner.selectedTab();
    if (tab && tab.group !== this.owner.tab(this.boundsTabId!)?.group) return;
    if (this.inputShield && !tab?.group.owner) this.inputShield.setVisible(false);
    if (this.visible && this.visible !== tab) {
      CursorOverlay.current.hints(this.visible.view.getBounds(), []);
      void this.cursorHints(this.visible, null);
      this.visible.picking = false;
      if (this.visible.group.owner) {
        CursorOverlay.current.pick();
        this.pickAt(this.visible, undefined, "hide");
      }
      if (this.visible.view.webContents.isFocused()) window?.webContents.focus();
      this.visible.view.setVisible(false);
    }
    const changed = this.visible !== tab;
    this.visible = tab;
    if (!tab || !window || !this.bounds) return;

    tab.view.setBounds(this.scaled(this.bounds));
    tab.view.setVisible(true);
    if (tab.group.owner) {
      if (tab.pickRects && controls(tab.group.owner)) {
        if (changed) this.pickAt(tab);
        else CursorOverlay.current.pick(tab.view.getBounds(), tab.pickRects, tab.view.webContents.getZoomFactor());
      }
      if (!this.inputShield) {
        this.inputShield = new Electron.WebContentsView();
        this.inputShield.setBackgroundColor("#00000000");
        this.inputShield.webContents.on("will-navigate", event => event.preventDefault());
        this.inputShield.webContents.on("before-mouse-event", (event, input) => {
          const tab = this.visible;
          const owner = tab?.group.owner;
          if (!tab || !owner) return;
          const picking = tab.picking && controls(owner);
          if (input.type === "mouseMove" || input.type === "mouseLeave") {
            if (picking) this.pickAt(tab, input.type === "mouseLeave" ? undefined : input);
            return;
          }
          if (input.type !== "mouseDown" || input.button !== "left") return;
          event.preventDefault();
          if (picking) this.confirmPick(tab, input);
          window.webContents.focus();
          Emit.send(withId(browserEvents.notice.focusReleased, tab.view.webContents.id));
        });
        void this.inputShield.webContents.loadURL("about:blank").catch(() => {});
      }
      const shield = this.inputShield;
      shield.setBounds(tab.view.getBounds());
      if (window.contentView.children.at(-1) !== shield) window.contentView.addChildView(shield);
      shield.setVisible(true);
    }
  }

  clearPick(tab: Tab) {
    tab.pickRects = undefined;
    if (this.visible === tab) CursorOverlay.current.pick();
  }

  confirmPick(tab: Tab, point: Electron.Point) {
    tab.picking = false;
    this.pickAt(tab, point, "confirm");
  }

  pickAt(tab: Tab, input?: Electron.Point, action: "preview" | "confirm" | "hide" | "clear" = "preview"): void {
    const page = tab.view.webContents;
    if (page.isDestroyed()) return;
    const zoom = page.getZoomFactor();
    const point = input ? { x: input.x / zoom, y: input.y / zoom } : null;
    const owner = tab.group.owner;
    const token = action === "confirm" ? randomUUID() : undefined;
    void callPage(page, "pick", point, token, action).then(picked => {
      if (token && picked && owner && this.visible === tab && tab.group.owner === owner && controls(owner)) {
        Emit.send(withId(browserEvents.notice.elementPicked, page.id), token);
      }
    }).catch(() => {});
  }

  pagePoint(tab: Tab, point: unknown): Electron.Point | undefined {
    if (!point || typeof point !== "object" || !AppWindow.win) return;
    const { x, y } = point as Electron.Point;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const zoom = AppWindow.win.webContents.getZoomFactor();
    const bounds = tab.view.getBounds();
    const left = Math.round(x * zoom);
    const top = Math.round(y * zoom);
    if (left >= 0 && top >= 0 && left < bounds.width && top < bounds.height) return { x: left, y: top };
    return undefined;
  }

  scaled({ x, y, width, height }: Electron.Rectangle): Electron.Rectangle {
    const zoom = AppWindow.win?.webContents.getZoomFactor() ?? 1;
    return {
      x: Math.round(x * zoom), y: Math.round(y * zoom),
      width: Math.max(1, Math.round(width * zoom)), height: Math.max(1, Math.round(height * zoom)),
    };
  }

  async cursorHints(tab: Tab, request: string | true | null) {
    if (this.visible !== tab && request !== null) return null;
    const page = tab.view.webContents;
    const window = AppWindow.win;
    if (!window || window.isDestroyed() || page.isDestroyed()) return null;
    const zoom = window.webContents.getZoomFactor();
    const result = await callPage(page, "elementHints", request, page.getZoomFactor()).catch(() => null);
    if (!result || this.visible !== tab) return null;
    return Array.isArray(result) ? result : { x: result.x / zoom, y: result.y / zoom };
  }
}
