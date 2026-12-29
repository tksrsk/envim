import { browserEvents, navigationEvents, withId, onPageMessage } from "envim/shared/common/events";
import * as Electron from "electron";
import { randomUUID } from "node:crypto";
import { join } from "path";

import type { IPickRects } from "envim/shared/common/overlay";
import type { IBrowserDropSide, IBrowserGroup, IBrowserTab, IBrowserState } from "envim/shared/common/types/browser";
import { CursorOverlay } from "envim/navigation/main/overlay";
import { AppWindow } from "envim/shared/main/window";
import { BrowserPage } from "envim/browser/main/page";
import { watchPasswords } from "envim/browser/main/passwords";
import { callPage } from "envim/browser/main/pageclient";
import { Emit } from "envim/shared/main/emit";
import { appState } from "envim/shared/main/state";
import { BrowserCommands, destination } from "envim/browser/main/commands";
import { BrowserView, controls } from "envim/browser/main/view";
import { emulatedViewport, onViewportChange, viewportDevices } from "envim/browser/main/emulation";

export interface BrowserOwner {
  readonly workspaceId: string;
  readonly sessionId?: string;
  toggle(guestId: number, share: boolean): void;
}

interface Group {
  id: string;
  name?: string;
  tabs: Tab[];
  focus?: number;
  active?: number;
  owner?: BrowserOwner;
}

export interface Tab {
  id: number;
  view: Electron.WebContentsView;
  page: BrowserPage;
  group: Group;
  favicon?: string;
  search?: string;
  picking?: boolean;
  cursor?: Electron.Point;
  pickRects?: IPickRects;
}

class BrowserTabs {
  private readonly tabs = new Map<number, Tab>();
  private groups: Group[] = [];
  private selected?: number;
  private readonly view = new BrowserView(this);
  private readonly commands = new BrowserCommands(this, this.view);

  constructor() {
    Emit.on(browserEvents.request.tabOpen, async (url: string) => { await this.open(url); });
    Emit.on(browserEvents.request.tabSelect, this.onBrowserTabSelect);
    Emit.on(browserEvents.request.tabClose, this.onBrowserTabClose);
    Emit.on(browserEvents.request.groupMove, this.onBrowserGroupMove);
    Emit.on(browserEvents.request.groupMerge, this.onBrowserGroupMerge);
    Emit.on(browserEvents.request.tabMove, this.onBrowserTabMove);
    Emit.on(browserEvents.request.boundsUpdate, this.view.onBrowserBoundsUpdate);
    Emit.on(browserEvents.request.tabControl, this.commands.onBrowserTabControl);
    Emit.on(browserEvents.request.deviceList, viewportDevices);
    Emit.on(browserEvents.request.snapshotTake, this.commands.onBrowserSnapshotTake);
    onViewportChange(() => this.publish());
  }

  private state(): IBrowserState {
    const tabState = ({ id, view, favicon, search, group }: Tab): IBrowserTab[] => {
      const page = view.webContents as Electron.WebContents | undefined;
      if (!page || page.isDestroyed()) return [];
      return [{
        id, url: page.getURL(), title: page.getTitle(), favicon, search,
        focused: !group.owner && page.isFocused(), loading: page.isLoadingMainFrame(), zoom: page.getZoomFactor(), viewport: emulatedViewport(page) ?? undefined,
      }];
    };
    return {
      selected: this.selected,
      groups: this.groups.flatMap(({ id, name, tabs, focus, active, owner }): IBrowserGroup[] => {
        const states = tabs.flatMap(tabState);
        return states.length ? [{ id, name, tabs: states, focus, active, sessionId: owner?.sessionId }] : [];
      }),
    };
  }

  tab(id: number): Tab | undefined {
    return this.tabs.get(id);
  }

  selectedTab(): Tab | undefined {
    return this.selected === undefined ? undefined : this.tabs.get(this.selected);
  }

  has(id: number): boolean {
    return this.tabs.has(id);
  }

  owner(id: number): BrowserOwner | undefined {
    return this.tabs.get(id)?.group.owner;
  }

  assign(id: number, owner: BrowserOwner | undefined): void {
    const tab = this.tabs.get(id);
    if (!tab || tab.group.owner === owner) return;

    const owned = !!tab.group.owner;
    this.place(tab, owner && this.groups.find(group => group.owner === owner));
    tab.group.owner = owner;
    tab.picking = false;
    if (owned) {
      this.view.clearPick(tab);
      this.view.pickAt(tab, undefined, "hide");
    }
    if (this.view.visible === tab) {
      if (owner && tab.view.webContents.isFocused()) AppWindow.win?.webContents.focus();
      this.view.updateVisibility();
    }
    this.publish();
  }

  renameGroup(id: string, name: string): void {
    const group = this.groups.find(group => group.id === id);
    if (!group || group.name === name) return;

    group.name = name;
    this.publish();
  }

  setActive(owner: BrowserOwner, id?: number): void {
    const group = id === undefined ? this.groups.find(group => group.owner === owner) : this.tabs.get(id)?.group;
    if (!group || group.owner !== owner || group.active === id) return;

    this.updateActive(group, id);
    this.publish();
  }

  private updateActive(group: Group, id?: number): void {
    const previous = group.tabs.find(tab => tab.id === group.active)?.view.webContents;
    const next = group.tabs.find(tab => tab.id === id)?.view.webContents;
    group.active = id;
    if (previous && !previous.isDestroyed()) {
      previous.endFrameSubscription();
      previous.setBackgroundThrottling(true);
    }
    if (next && !next.isDestroyed()) {
      next.setBackgroundThrottling(false);
      next.beginFrameSubscription(true, () => {});
    }
  }

  private place(tab: Tab, target?: Group): void {
    const previous = tab.group as Group | undefined;
    if (target && target === previous) return;
    const group = target ?? { id: randomUUID(), tabs: [] };
    if (!target) this.groups.splice(previous ? this.groups.indexOf(previous) + 1 : this.groups.length, 0, group);
    if (previous) this.leave(tab);
    group.tabs.push(tab);
    tab.group = group;
    if (this.selected === tab.id) group.focus = tab.id;
  }

  private leave(tab: Tab): void {
    const { group } = tab;
    if (group.active === tab.id) this.updateActive(group);
    group.tabs = group.tabs.filter(item => item !== tab);
    if (group.focus === tab.id) group.focus = undefined;
    if (!group.tabs.length) this.groups = this.groups.filter(item => item !== group);
  }

  publish(): void {
    const browser = this.state();
    appState.update(state => ({ ...state, browser }));
  }

  private onBrowserTabSelect = (kind: "group" | "tab", id: string | number, reveal = false): void => {
    const group = kind === "group" ? this.groups.find(group => group.id === id) : undefined;
    const tabId = kind === "tab" ? id : group?.focus ?? group?.tabs[0]?.id;
    const targetTab = this.groups.flatMap(group => group.tabs).find(tab => tab.id === tabId);
    if (!targetTab) return;

    this.selected = targetTab.id;
    targetTab.group.focus = targetTab.id;
    this.view.updateVisibility();
    this.publish();
    if (reveal) Emit.send(browserEvents.notice.surfaceRevealed);
  };

  private onBrowserTabClose = (id: number) => {
    const tab = this.tabs.get(id);
    if (!tab?.group.owner) tab?.view.webContents.close();
  };

  private onBrowserGroupMove = (id: string, target: string) => {
    const from = this.groups.findIndex(group => group.id === id);
    const to = this.groups.findIndex(group => group.id === target);
    if (from < 0 || to < 0 || from === to) return;

    this.groups.splice(to, 0, ...this.groups.splice(from, 1));
    this.publish();
  };

  private onBrowserGroupMerge = (id: string, target: string) => {
    const group = this.groups.find(group => group.id === id);
    const dest = this.groups.find(group => group.id === target);
    if (!group || !dest || group === dest || group.owner) return;

    for (const tab of [...group.tabs]) this.join(tab, dest);
    this.publish();
  };

  private onBrowserTabMove = (id: number, target: string, side: IBrowserDropSide) => {
    const tab = this.tabs.get(id);
    const dest = this.groups.find(group => group.id === target);
    if (!tab || !dest || tab.group === dest && tab.group.tabs.length === 1) return;

    if (side === "join") this.join(tab, dest);
    else if (this.release(tab)) {
      if (tab.group.tabs.length > 1) this.place(tab);
      this.groups.splice(this.groups.indexOf(tab.group), 1);
      this.groups.splice(this.groups.indexOf(dest) + (side === "after" ? 1 : 0), 0, tab.group);
    }
    this.publish();
  };

  private join(tab: Tab, dest: Group): void {
    if (tab.group === dest) return;
    if (!dest.owner) {
      if (this.release(tab)) this.place(tab, dest);
    } else if (controls(dest.owner) && !tab.group.owner) {
      dest.owner.toggle(tab.id, true);
    }
  }

  private release(tab: Tab): boolean {
    const { owner, active } = tab.group;
    if (!owner) return true;
    if (!controls(owner) || active === tab.id) return false;
    owner.toggle(tab.id, false);
    return true;
  }

  private create(options?: Electron.BrowserWindowConstructorOptions): Tab {
    const window = AppWindow.win;
    if (!window || window.isDestroyed()) throw new Error("The browser window is unavailable.");
    const view = new Electron.WebContentsView({ ...options, webPreferences: {
      ...options?.webPreferences, preload: join(__dirname, "../preload/browser.js"), webviewTag: false, nodeIntegration: false, contextIsolation: true, sandbox: true,
      focusOnNavigation: false,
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
    const tab = { id, view } as Tab;
    this.tabs.set(id, tab);
    this.place(tab);
    page.on("before-input-event", event => {
      if (tab.group.owner) event.preventDefault();
    });
    onPageMessage(page.ipc, navigationEvents.page.pageHintChanged, (event, hints) => {
      if (this.view.visible === tab && event.senderFrame === page.mainFrame) CursorOverlay.current.hints(view.getBounds(), hints);
    });
    onPageMessage(page.ipc, browserEvents.page.pickChanged, (event, rects) => {
      if (event.senderFrame !== page.mainFrame || this.view.visible !== tab || !tab.group.owner || !controls(tab.group.owner)) return;
      tab.pickRects = rects.hover ? rects : undefined;
      CursorOverlay.current.pick(view.getBounds(), rects, page.getZoomFactor());
    });
    watchPasswords(page, () => !!tab.group.owner);
    tab.page = new BrowserPage(page, url => void this.open(url).catch(() => {}), details => {
      if (!/^(https?:\/\/|about:blank$)/i.test(details.url)) return { action: "deny" };
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: options => {
          const child = this.create(options).view.webContents;
          setImmediate(() => {
            if (child.isDestroyed()) return;
            const { owner } = tab.group;
            if (owner) {
              owner.toggle(child.id, true);
              return;
            }
            this.place(this.tabs.get(child.id)!, tab.group);
            if (details.disposition !== "background-tab" && this.view.visible === tab) this.onBrowserTabSelect("tab", child.id, true);
            else this.publish();
          });
          return child;
        },
      };
    }, () => Emit.send(withId(browserEvents.notice.focusReleased, id)));
    const publish = () => this.publish();
    page.on("did-start-loading", publish);
    page.on("did-stop-loading", () => {
      publish();
      if (tab.group.owner || this.view.visible !== tab || !page.isFocused() || window.isDestroyed()) return;
      window.webContents.focus();
      Emit.send(withId(browserEvents.notice.focusReleased, id));
    });
    page.on("did-navigate-in-page", publish);
    page.on("page-title-updated", publish);
    page.on("focus", () => {
      if (tab.group.owner && !window.isDestroyed()) window.webContents.focus();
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
      void callPage(page, "scrolledSince", page.getZoomFactor()).catch(() => ({ x: 0, y: 0 })).then(({ x, y }) => {
        if (!AppWindow.win) return;
        const zoom = AppWindow.win.webContents.getZoomFactor();
        const center = { x: selectionArea.x + selectionArea.width / 2, y: selectionArea.y + selectionArea.height / 2 };
        Emit.send(withId(browserEvents.notice.searchMatched, id), { x: (center.x - x) / zoom, y: (center.y - y) / zoom });
      });
    });
    page.on("did-navigate", () => {
      this.view.clearPick(tab);
      if (this.view.visible === tab && tab.picking && tab.group.owner && controls(tab.group.owner)) this.view.pickAt(tab, tab.cursor);
      publish();
    });
    page.once("destroyed", () => {
      this.view.clearPick(tab);
      if (!window.isDestroyed()) {
        window.contentView.removeChildView(view);
      }
      const index = [...this.tabs.keys()].indexOf(id);
      this.tabs.delete(id);
      this.leave(tab);
      if (this.selected === id) {
        this.selected = [...this.tabs.keys()][Math.min(index, this.tabs.size - 1)];
        if (this.view.visible === tab) this.view.visible = undefined;
        this.view.updateVisibility();
      }
      this.publish();
    });
    return tab;
  }

  async open(url = "", reveal = true): Promise<Electron.WebContents> {
    const page = this.create().view.webContents;
    if (reveal || this.selected === undefined) this.onBrowserTabSelect("tab", page.id, reveal);
    else this.publish();
    try {
      await page.loadURL(destination(url));
      this.publish();
      return page;
    } catch (error) {
      if (page.isDestroyed()) throw new DOMException("The tab was closed.", "AbortError");
      page.close();
      throw error;
    }
  }
}

export const browserTabs = new BrowserTabs();
