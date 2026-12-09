import * as Electron from "electron";
import { randomUUID } from "node:crypto";

import type { BrowserTabCommand, IBrowserTab, IBrowserState } from "common/interface";
import { Bootstrap } from "main/bootstrap";
import { Setting } from "main/setting";
import { BrowserPage } from "main/browser/page";
import { elementHints, placeCaret, scrollDelta, snapshotScroll } from "main/browser/cursor";
import { Emit } from "main/emit";
import { acquireDebugger } from "main/browser/mcp/cdp";
import { emulateDevice, emulatedViewport, viewportDevices } from "main/browser/mcp/viewport";

interface Tab {
  view: Electron.WebContentsView;
  page: BrowserPage;
  favicon?: string;
  owner?: string;
  search?: string;
  selection?: Electron.Rectangle;
  selectionQueue?: Promise<void>;
  selectionPaintPending?: boolean;
}

class BrowserTabs {
  private readonly tabs = new Map<number, Tab>();
  private selected?: number;
  private visible?: Tab;
  private inputShield?: Electron.WebContentsView;
  private bounds?: Electron.Rectangle;
  private boundsOwner?: string;
  private viewer?: string;
  private readonly active = new Map<string, number>();

  constructor() {
    Emit.on("browser:open", async (url: string) => { await this.open(url); });
    Emit.on("browser:tabs:get", this.onBrowserTabsGet);
    Emit.on("browser:tabs:select", this.onBrowserTabsSelect);
    Emit.on("browser:tabs:close", this.onBrowserTabsClose);
    Emit.on("browser:tabs:move", this.onBrowserTabsMove);
    Emit.on("browser:bounds:update", this.onBrowserBoundsUpdate);
    Emit.on("browser:tab:command", this.onBrowserTabCommand);
    Emit.on("browser:devices", viewportDevices);
    Emit.on("browser:snapshot", this.onBrowserSnapshot);
  }

  private onBrowserTabsGet = (): IBrowserState => {
    return {
      selected: this.selected,
      tabs: [...this.tabs].flatMap(([id, tab]): IBrowserTab[] => {
        const page = tab.view.webContents as Electron.WebContents | undefined;
        if (!page || page.isDestroyed()) return [];
        return [{
          id, url: page.getURL(), title: page.getTitle(), favicon: tab.favicon, owner: tab.owner, search: tab.search,
          active: !!tab.owner && this.active.get(tab.owner) === id,
          focused: page.isFocused(), loading: page.isLoadingMainFrame(), zoom: page.getZoomFactor(), viewport: emulatedViewport(page) ?? undefined,
        }];
      }),
    };
  };

  has(id: number): boolean {
    return this.tabs.has(id);
  }

  owner(id: number): string | undefined {
    return this.tabs.get(id)?.owner;
  }

  setOwner(id: number, owner: string | undefined): void {
    const tab = this.tabs.get(id);
    if (!tab || tab.owner === owner) return;

    if (tab.owner && this.active.get(tab.owner) === id) this.active.delete(tab.owner);
    tab.owner = owner;
    if (!owner) this.pickAt(tab, undefined, true);
    if (this.visible === tab) {
      if (owner && tab.view.webContents.isFocused()) Bootstrap.win?.webContents.focus();
      this.updateVisibility();
    }
    this.publish();
  }

  setActive(id: number): void {
    const owner = this.tabs.get(id)?.owner;
    if (!owner || this.active.get(owner) === id) return;

    this.active.set(owner, id);
    this.publish();
  }

  publish(): void {
    Emit.send("browser:tabs:changed", this.onBrowserTabsGet());
  }

  private select(id: number, reveal = false): void {
    if (!this.tabs.has(id)) return;
    this.selected = id;
    this.updateVisibility();
    this.publish();
    if (reveal) Emit.send("browser:surface:show");
  }

  private onBrowserTabsSelect = (id: number) => {
    this.select(id);
  };

  private onBrowserTabsClose = (id: number) => {
    const tab = this.tabs.get(id);
    if (!tab?.owner) tab?.view.webContents.close();
  };

  private onBrowserTabsMove = (id: number, target: number) => {
    const ids = [...this.tabs.keys()];
    const from = ids.indexOf(id);
    const to = ids.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;

    ids.splice(to, 0, ...ids.splice(from, 1));
    const tabs = new Map(this.tabs);
    this.tabs.clear();
    ids.forEach(id => this.tabs.set(id, tabs.get(id)!));
    this.publish();
  };

  private onBrowserSnapshot = async (id: number, bounds: Electron.Rectangle): Promise<string | undefined> => {
    const tab = this.tabs.get(id);
    const page = tab?.view.webContents;
    if (!tab || !page || page.isDestroyed()) return;
    if (this.visible !== tab) {
      tab.view.setBounds(this.scaled(bounds));
      const { send, release } = acquireDebugger(page);
      try {
        const timeout = new Promise<undefined>(resolve => setTimeout(resolve, 1000));
        const shot = send("Page.captureScreenshot", { format: "jpeg", quality: 90 }) as Promise<{ data: string }>;
        const result = await Promise.race([shot, timeout]).catch(() => undefined);
        if (result) return `data:image/jpeg;base64,${result.data}`;
      } finally {
        release();
      }
    }
    if (page.isDestroyed()) return;
    const image = await page.capturePage();
    return image.isEmpty() ? undefined : `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`;
  };

  private scaled({ x, y, width, height }: Electron.Rectangle): Electron.Rectangle {
    const zoom = Bootstrap.win?.webContents.getZoomFactor() ?? 1;
    return {
      x: Math.round(x * zoom), y: Math.round(y * zoom),
      width: Math.max(1, Math.round(width * zoom)), height: Math.max(1, Math.round(height * zoom)),
    };
  }

  private onBrowserBoundsUpdate = (bounds: Electron.Rectangle | null, viewer?: string, tabId?: number) => {
    this.viewer = viewer;
    this.boundsOwner = tabId === undefined ? undefined : this.tabs.get(tabId)?.owner;
    this.bounds = bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) &&
      bounds.width > 0 && bounds.height > 0 ? bounds : undefined;
    this.updateVisibility();
  };

  private updateVisibility(): void {
    const window = Bootstrap.win;
    const tab = this.bounds && this.selected !== undefined ? this.tabs.get(this.selected) : undefined;
    if (tab && tab.owner !== this.boundsOwner) return;
    if (this.inputShield && !tab?.owner) this.inputShield.setVisible(false);
    if (this.visible && this.visible !== tab) {
      void this.cursorHints(this.visible, null);
      if (this.visible.selection) void this.showSelection(this.visible, null).catch(() => {});
      if (this.visible.owner) this.pickAt(this.visible);
      if (this.visible.view.webContents.isFocused()) window?.webContents.focus();
      this.visible.view.setVisible(false);
    }
    this.visible = tab;
    if (!tab || !window || !this.bounds) return;

    tab.view.setBounds(this.scaled(this.bounds));
    tab.view.setVisible(true);
    if (tab.owner) {
      if (!this.inputShield) {
        this.inputShield = new Electron.WebContentsView();
        this.inputShield.setBackgroundColor("#00000000");
        this.inputShield.webContents.on("will-navigate", event => event.preventDefault());
        this.inputShield.webContents.on("before-mouse-event", (event, input) => {
          const tab = this.visible;
          if (!tab?.owner) return;
          const picking = tab.owner === this.viewer;
          if (input.type === "mouseMove" || input.type === "mouseLeave") {
            if (picking) this.pickAt(tab, input);
            return;
          }
          if (input.type !== "mouseDown" || input.button !== "left") return;
          event.preventDefault();
          if (picking) this.pickAt(tab, input);
          window.webContents.focus();
          Emit.send(`browser:mode:command:${tab.view.webContents.id}`);
        });
        void this.inputShield.webContents.loadURL("about:blank").catch(() => {});
      }
      const shield = this.inputShield;
      shield.setBounds(tab.view.getBounds());
      if (window.contentView.children.at(-1) !== shield) window.contentView.addChildView(shield);
      shield.setVisible(true);
    }
  }

  private pickAt(tab: Tab, input?: Electron.MouseInputEvent, clearStyle = false): void {
    const page = tab.view.webContents;
    if (page.isDestroyed()) return;
    const zoom = page.getZoomFactor();
    const point = input && input.type !== "mouseLeave" ? { x: input.x / zoom, y: input.y / zoom } : null;
    const token = input?.type === "mouseDown" ? randomUUID() : undefined;
    void page.executeJavaScriptInIsolatedWorld(1001, [{ code: pickScript(point, token, clearStyle) }]).then(picked => {
      if (token && picked === true) Emit.send(`browser:element-picked:${page.id}`, token);
    }).catch(() => {});
  }

  private create(options?: Electron.BrowserWindowConstructorOptions): Tab {
    const window = Bootstrap.win;
    if (!window || window.isDestroyed()) throw new Error("The browser window is unavailable.");
    const view = new Electron.WebContentsView({ ...options, webPreferences: {
      ...options?.webPreferences, preload: undefined, webviewTag: false, nodeIntegration: false, contextIsolation: true, sandbox: true,
    } });
    view.setBounds({ x: 0, y: 0, width: 1024, height: 768 });
    view.setVisible(false);
    const attach = () => {
      if (!window.isDestroyed() && !view.webContents.isDestroyed()) window.contentView.addChildView(view);
    };
    if (options) setImmediate(attach);
    else attach();
    const page = view.webContents;
    const { id } = page;
    const tab = { view } as Tab;
    this.tabs.set(id, tab);
    page.on("before-input-event", event => {
      if (tab.owner) event.preventDefault();
    });
    tab.page = new BrowserPage(page, url => void this.open(url).catch(() => {}), details => {
      if (!/^(https?:\/\/|about:blank$)/i.test(details.url)) return { action: "deny" };
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: options => {
          const child = this.create(options).view.webContents;
          setImmediate(() => {
            if (child.isDestroyed()) return;
            if (tab.owner) void Emit.share("browser:share:toggle", tab.owner, child.id, true);
            else if (details.disposition !== "background-tab" && this.visible === tab) this.select(child.id, true);
            else this.publish();
          });
          return child;
        },
      };
    }, () => Emit.send(`browser:mode:command:${id}`));
    const publish = () => this.publish();
    page.on("did-start-loading", publish);
    page.on("did-stop-loading", () => {
      publish();
      if (tab.owner || this.visible !== tab || !page.isFocused() || window.isDestroyed()) return;
      window.webContents.focus();
      Emit.send(`browser:mode:command:${id}`);
    });
    page.on("did-navigate-in-page", publish);
    page.on("page-title-updated", publish);
    page.on("focus", () => {
      if (tab.owner && !window.isDestroyed()) window.webContents.focus();
      publish();
    });
    page.on("blur", publish);
    page.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument || !tab.favicon) return;
      tab.favicon = undefined;
      publish();
    });
    page.on("page-favicon-updated", (_event, urls) => {
      const favicon = urls.find(url => /^(https?:\/\/|data:image\/)/i.test(url));
      if (tab.favicon === favicon) return;
      tab.favicon = favicon;
      publish();
    });
    page.on("found-in-page", (_event, { finalUpdate, selectionArea }) => {
      if (!finalUpdate || !selectionArea) return;
      void page.executeJavaScriptInIsolatedWorld(1001, [{
        code: `(${scrollDelta.toString()})(${page.getZoomFactor()})`,
      }]).catch(() => ({ x: 0, y: 0 })).then(({ x, y }: { x: number; y: number }) => {
        if (!Bootstrap.win) return;
        const zoom = Bootstrap.win.webContents.getZoomFactor();
        Emit.send(`browser:found:${id}`, { x: (selectionArea.x - x) / zoom, y: (selectionArea.y - y) / zoom });
      });
    });
    page.on("did-navigate", publish);
    page.once("destroyed", () => {
      if (!window.isDestroyed()) {
        window.contentView.removeChildView(view);
      }
      const index = [...this.tabs.keys()].indexOf(id);
      this.tabs.delete(id);
      if (this.selected === id) {
        this.selected = [...this.tabs.keys()][Math.min(index, this.tabs.size - 1)];
        if (this.visible === tab) this.visible = undefined;
        this.updateVisibility();
      }
      this.publish();
    });
    return tab;
  }

  async open(url = "", reveal = true): Promise<Electron.WebContents> {
    const page = this.create().view.webContents;
    if (reveal || this.selected === undefined) this.select(page.id, reveal);
    else this.publish();
    try {
      await page.loadURL(this.destination(url));
      this.publish();
      return page;
    } catch (error) {
      if (!page.isDestroyed()) page.close();
      throw error;
    }
  }

  private destination(url: string): string {
    const text = url.trim();
    const engine = Setting.get()?.searchengines?.find(item => item.selected);
    return !text ? "about:blank" : /^(?:https?:\/\/|file:\/\/|about:|data:)/i.test(text)
      ? text : engine?.uri.replace("${query}", encodeURIComponent(text)) ?? "about:blank";
  }

  private pageRect(tab: Tab, rect: unknown): Electron.Rectangle | undefined {
    if (!rect || typeof rect !== "object" || !Bootstrap.win) return;
    const { x, y, width, height } = rect as Electron.Rectangle;
    if (![x, y, width, height].every(Number.isFinite)) return;
    const zoom = Bootstrap.win.webContents.getZoomFactor();
    const bounds = tab.view.getBounds();
    const left = Math.max(0, Math.round(x * zoom));
    const top = Math.max(0, Math.round(y * zoom));
    const right = Math.min(bounds.width, Math.round((x + width) * zoom));
    const bottom = Math.min(bounds.height, Math.round((y + height) * zoom));
    if (left < right && top < bottom) return { x: left, y: top, width: right - left, height: bottom - top };
    return undefined;
  }

  private queueSelection(tab: Tab, action: () => Promise<void>): Promise<void> {
    const operation = (tab.selectionQueue ?? Promise.resolve()).catch(() => {}).then(action);
    tab.selectionQueue = operation;
    return operation;
  }

  private async paintSelection(tab: Tab, bounds?: Electron.Rectangle, waitForPaint = false): Promise<void> {
    const page = tab.view.webContents;
    if (page.isDestroyed()) return;
    const zoom = page.getZoomFactor();
    await page.executeJavaScriptInIsolatedWorld(1001, [{ code: `(() => {
      const bounds = ${JSON.stringify(bounds ?? null)};
      let marker = globalThis.envimCaptureMarker;
      if (!bounds) {
        marker?.remove();
      } else {
        marker ??= document.createElement("div");
        globalThis.envimCaptureMarker = marker;
        const scale = ${zoom} * (window.visualViewport?.scale || 1);
        Object.assign(marker.style, {
          position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none",
          transition: "transform 100ms linear, width 100ms linear, height 100ms linear",
          backdropFilter: "invert(1)", boxShadow: "0 0 2px 2px rgba(0, 0, 0, 0.2)",
          transform: "translate(" + bounds.x / scale + "px, " + bounds.y / scale + "px)",
          width: bounds.width / scale + "px", height: bounds.height / scale + "px",
        });
        if (!marker.isConnected) document.documentElement.append(marker);
      }
      if (${waitForPaint} && !document.hidden) {
        return new Promise(resolve => {
          requestAnimationFrame(() => requestAnimationFrame(resolve));
          setTimeout(resolve, 150);
        });
      }
    })()` }]);
  }

  private showSelection(tab: Tab, rect: unknown): Promise<void> {
    tab.selection = this.visible === tab ? this.pageRect(tab, rect) : undefined;
    if (tab.selectionPaintPending) return tab.selectionQueue!;
    tab.selectionPaintPending = true;
    return this.queueSelection(tab, () => {
      tab.selectionPaintPending = false;
      return this.paintSelection(tab, tab.selection);
    });
  }

  private capture(tab: Tab, rect: unknown): Promise<void> {
    return this.queueSelection(tab, async () => {
      if (this.visible !== tab) return;
      const bounds = this.pageRect(tab, rect);
      if (rect != null && !bounds) return;
      await this.paintSelection(tab, undefined, true);
      try {
        if (this.visible !== tab || tab.view.webContents.isDestroyed()) return;
        const image = await tab.view.webContents.capturePage(bounds);
        if (image.isEmpty()) return;
        const png = new Blob([new Uint8Array(image.toPNG())], { type: "image/png" });
        await Electron.clipboard.write([new Electron.ClipboardItem({ "image/png": png })]);
      } finally {
        if (this.visible === tab && tab.selection) await this.paintSelection(tab, tab.selection);
      }
    });
  }

  private async cursorHints(tab: Tab, request: Electron.Rectangle | string | null) {
    if (this.visible !== tab && request !== null) return null;
    const page = tab.view.webContents;
    const window = Bootstrap.win;
    if (!window || window.isDestroyed() || page.isDestroyed()) return null;
    const zoom = window.webContents.getZoomFactor();
    let input: Electron.Rectangle | string | null;
    if (request === null || typeof request === "string") input = request;
    else {
      const point = this.pageRect(tab, request);
      if (!point) return null;
      input = point;
    }
    const result = await page.executeJavaScriptInIsolatedWorld(1001, [{
      code: `(${elementHints.toString()})(${JSON.stringify(input)}, ${page.getZoomFactor()})`,
    }]).catch(() => null);
    if (!result || this.visible !== tab) return null;
    return Array.isArray(result) ? result : { x: result.x / zoom, y: result.y / zoom };
  }

  private async find(tab: Tab, text: string, forward: boolean, origin: unknown) {
    const page = tab.view.webContents;
    if (tab.search !== text) {
      tab.search = text;
      this.publish();
    }
    if (!text) return page.stopFindInPage("clearSelection");
    const point = this.visible === tab ? this.pageRect(tab, origin) : undefined;
    if (point) {
      await page.executeJavaScriptInIsolatedWorld(1001, [{
        code: `(${placeCaret.toString()})(${JSON.stringify(point)}, ${page.getZoomFactor()})`,
      }]).catch(() => {});
    }
    await page.executeJavaScriptInIsolatedWorld(1001, [{ code: `(${snapshotScroll.toString()})()` }]).catch(() => {});
    if (!page.isDestroyed()) page.findInPage(text, { forward, findNext: !!point });
  }

  private onBrowserTabCommand = (id: number, ...[action, arg, forward = true, origin]: BrowserTabCommand) => {
    const tab = this.tabs.get(id);
    if (!tab) return;
    if (tab.owner && action !== "selection" && action !== "capture" && action !== "cursor" &&
      action !== "cursor-hints") return;
    const page = tab.view.webContents;
    switch (action) {
      case "navigate": if (typeof arg === "string") { void page.loadURL(this.destination(arg)).catch(() => {}); } break;
      case "back": if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack(); break;
      case "forward": if (page.navigationHistory.canGoForward()) page.navigationHistory.goForward(); break;
      case "reload": page.reloadIgnoringCache(); break;
      case "stop": page.stop(); break;
      case "find": if (typeof arg === "string") return this.find(tab, arg, !!forward, origin); break;
      case "stop-find": page.stopFindInPage("clearSelection"); break;
      case "send-escape":
        if (this.visible === tab) page.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
        break;
      case "zoom": if (typeof arg === "number" && Number.isFinite(arg)) { page.setZoomFactor(Math.min(3, Math.max(0.3, Math.round((page.getZoomFactor() + arg) * 10) / 10))); this.publish(); } break;
      case "viewport": if (typeof arg === "string" || arg === null) void emulateDevice(page, arg).catch(() => {}); break;
      case "selection": return this.showSelection(tab, arg);
      case "capture": return this.capture(tab, arg);
      case "cursor": {
        if (this.visible !== tab || !arg || typeof arg !== "object") break;
        const { point, selection } = arg as { point?: unknown; selection?: unknown };
        const bounds = tab.owner ? undefined : this.pageRect(tab, point);
        if (bounds) page.sendInputEvent({ type: "mouseMove", x: bounds.x, y: bounds.y });
        return this.showSelection(tab, selection);
      }
      case "cursor-hints": return this.cursorHints(tab, arg);
      case "cursor-click": {
        if (this.visible !== tab) break;
        const point = this.pageRect(tab, arg);
        if (!point) break;
        const { x, y } = point;
        page.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        page.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        break;
      }
      case "scroll": {
        if (this.visible !== tab || !arg || typeof arg !== "object") break;
        const { direction, point } = arg as { direction?: unknown; point?: unknown };
        const bounds = this.pageRect(tab, point);
        const height = tab.view.getBounds().height;
        const delta = new Map([
          ["h", [100, 0]], ["j", [0, -100]], ["k", [0, 100]], ["l", [-100, 0]],
          ["u", [0, height]], ["d", [0, -height]],
        ]).get(String(direction));
        if (bounds && delta) page.sendInputEvent({ type: "mouseWheel", x: bounds.x, y: bounds.y, deltaX: delta[0], deltaY: delta[1] });
        break;
      }
      case "scroll-edge":
        if (this.visible === tab) {
          void page.executeJavaScript(arg === "top" ? "window.scrollTo(0, 0)" : "window.scrollTo(0, document.documentElement.scrollHeight)").catch(() => {});
        }
        break;
      case "focus": if (this.visible === tab) page.focus(); break;
      case "devtools": tab.page.openDevtools(); break;
    }
    return undefined;
  };

}

export const browserTabs = new BrowserTabs();

function pickScript(point: { x: number; y: number } | null, token?: string, clearStyle = false): string {
  return `(() => {
    const point = ${JSON.stringify(point)};
    const token = ${JSON.stringify(token)};
    const hit = point && document.elementFromPoint(point.x, point.y);
    let target = hit instanceof Element && hit !== document.body && hit !== document.documentElement ? hit : null;
    while (target?.parentElement && !(target instanceof HTMLElement)) {
      target = target.parentElement;
    }
    if (target === document.body || target === document.documentElement) target = hit;
    const previous = globalThis.envimPickHighlight;
    if (previous !== target) {
      previous?.removeAttribute('data-envim-picking');
      target?.setAttribute('data-envim-picking', '');
      globalThis.envimPickHighlight = target;
    }
    if (target && !globalThis.envimPickStyle?.isConnected) {
      const style = document.createElement('style');
      style.textContent = [
        '[data-envim-pick-current]{outline:2px solid #9968cc!important}',
        '[data-envim-picking]:not([data-envim-pick-current]){outline:2px dotted #9968cc!important}',
      ].join(' ');
      document.documentElement.append(style);
      globalThis.envimPickStyle = style;
    }
    if (${clearStyle}) {
      globalThis.envimCurrentPick?.removeAttribute('data-envim-pick-current');
      delete globalThis.envimCurrentPick;
      globalThis.envimPickStyle?.remove();
      delete globalThis.envimPickStyle;
    }
    if (!target || !token) return false;
    globalThis.envimCurrentPick?.removeAttribute('data-envim-pick-current');
    target.setAttribute('data-envim-pick-current', '');
    globalThis.envimCurrentPick = target;
    target.setAttribute('data-envim-picked', [target.getAttribute('data-envim-picked'), token].filter(Boolean).join(' '));
    return true;
  })()`;
}
