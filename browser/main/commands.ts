import * as Electron from "electron";

import { browserEvents, withId } from "envim/shared/common/events";
import type { IBrowserTabCommand } from "envim/shared/common/types/browser";
import { scrollDelta } from "envim/navigation/common/normalkeys";
import { AppWindow } from "envim/shared/main/window";
import { Emit } from "envim/shared/main/emit";
import { Setting } from "envim/shared/main/setting";
import { acquireDebugger } from "envim/browser/main/debugger";
import { emulateDevice } from "envim/browser/main/emulation";
import { callPage } from "envim/browser/main/pageclient";
import type { Tab } from "envim/browser/main/tabs";
import { controls, type BrowserView } from "envim/browser/main/view";

interface CommandOwner {
  tab(id: number): Tab | undefined;
  publish(): void;
}

const thumbnailMaxSize = 320;

// The address that an input means: a URL as it is, anything else as a search.
export function destination(url: string): string {
  const text = url.trim();
  const engine = Setting.get()?.searchengines?.find(item => item.selected);
  return !text ? "about:blank" : /^(?:https?:\/\/|file:\/\/|about:|data:)/i.test(text)
    ? text : engine?.uri.replace("${query}", encodeURIComponent(text)) ?? "about:blank";
}

// What the pane asks of a tab: its commands and its pictures.
export class BrowserCommands {
  constructor(private readonly owner: CommandOwner, private readonly view: BrowserView) {}

  onBrowserTabControl = (id: number, ...[action, arg, forward = true, origin]: IBrowserTabCommand) => {
    const tab = this.owner.tab(id);
    if (!tab) return;
    if (action === "picking") {
      if (arg) {
        const owner = tab.group.owner;
        tab.picking = this.view.visible === tab && !!owner && controls(owner);
        if (tab.picking && tab.cursor) this.view.pickAt(tab, tab.cursor);
      } else if (tab.picking) {
        tab.picking = false;
        this.view.pickAt(tab);
      }
      return;
    }
    if (tab.group.owner && action === "cursor-click") {
      if (tab.picking && this.view.visible === tab && controls(tab.group.owner)) {
        const point = this.view.pagePoint(tab, arg);
        if (point) {
          this.view.confirmPick(tab, point);
          Emit.send(withId(browserEvents.notice.focusReleased, id));
        }
      }
      return;
    }
    if (tab.group.owner && action !== "cursor" && action !== "cursor-hints" && action !== "capture") return;
    const page = tab.view.webContents;
    switch (action) {
      case "navigate": if (typeof arg === "string") { void page.loadURL(destination(arg)).catch(() => {}); } break;
      case "back": if (page.navigationHistory.canGoBack()) page.navigationHistory.goBack(); break;
      case "forward": if (page.navigationHistory.canGoForward()) page.navigationHistory.goForward(); break;
      case "reload": page.reloadIgnoringCache(); break;
      case "stop": page.stop(); break;
      case "find": if (typeof arg === "string") return this.find(tab, arg, !!forward, origin); break;
      case "stop-find": page.stopFindInPage("clearSelection"); break;
      case "send-escape":
        if (this.view.visible === tab) tab.page.sendEscape();
        break;
      case "zoom": if (typeof arg === "number" && Number.isFinite(arg)) { page.setZoomFactor(Math.min(3, Math.max(0.3, Math.round((page.getZoomFactor() + arg) * 10) / 10))); this.owner.publish(); } break;
      case "viewport": if (typeof arg === "string" || arg === null) void emulateDevice(page, arg).catch(() => {}); break;
      case "cursor": {
        if (this.view.visible !== tab) break;
        const point = this.view.pagePoint(tab, arg);
        tab.cursor = point;
        if (tab.group.owner) {
          if (tab.picking && controls(tab.group.owner)) this.view.pickAt(tab, point);
        } else if (point) page.sendInputEvent({ type: "mouseMove", ...point });
        break;
      }
      case "cursor-hints": return this.view.cursorHints(tab, arg);
      case "capture": return this.capture(tab, arg);
      case "cursor-click": return this.click(tab, arg);
      case "scroll": {
        if (this.view.visible !== tab || !arg || typeof arg !== "object") break;
        return this.scroll(tab, arg);
      }
      case "scroll-edge": {
        if (this.view.visible !== tab || !arg || typeof arg !== "object") break;
        const { edge, point } = arg as { edge?: unknown; point?: unknown };
        const at = this.view.pagePoint(tab, point);
        if (at) void callPage(page, "scrollEdge", edge === "top" ? "top" : "bottom", at, page.getZoomFactor()).catch(() => {});
        break;
      }
      case "devtools": tab.page.openDevtools(); break;
    }
    return undefined;
  };

  onBrowserSnapshotTake = async (id: number, bounds: Electron.Rectangle, mode?: "thumbnail"): Promise<string | undefined> => {
    const tab = this.owner.tab(id);
    const page = tab?.view.webContents;
    if (!tab || !page || page.isDestroyed()) return;
    if (this.view.visible !== tab) {
      tab.view.setBounds(this.view.scaled(bounds));
      const { send, release } = acquireDebugger(page);
      try {
        const timeout = new Promise<undefined>(resolve => setTimeout(resolve, 1000));
        const shot = send("Page.captureScreenshot", mode === "thumbnail" ? { format: "jpeg", quality: 90 } : { format: "png" }) as Promise<{ data: string }>;
        const result = await Promise.race([shot, timeout]).catch(() => undefined);
        if (result?.data) {
          if (mode !== "thumbnail") return `data:image/png;base64,${result.data}`;
          const url = `data:image/jpeg;base64,${result.data}`;
          const image = Electron.nativeImage.createFromDataURL(url);
          const { width, height } = image.getSize();
          const thumbnail = image.resize(width >= height ? { width: thumbnailMaxSize } : { height: thumbnailMaxSize });
          return `data:image/jpeg;base64,${thumbnail.toJPEG(90).toString("base64")}`;
        }
      } finally {
        release();
      }
    }
    if (page.isDestroyed()) return;
    const image = await page.capturePage();
    if (image.isEmpty()) return undefined;
    return mode === "thumbnail" ? `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`
      : `data:image/png;base64,${image.toPNG().toString("base64")}`;
  };

  private async capture(tab: Tab, rect: unknown) {
    if (this.view.visible !== tab) return;
    const bounds = rect == null ? undefined : this.view.scaled(rect as Electron.Rectangle);
    if (bounds && ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return;
    const image = await tab.view.webContents.capturePage(bounds);
    if (image.isEmpty()) return;
    const png = new Blob([new Uint8Array(image.toPNG())], { type: "image/png" });
    await Electron.clipboard.write([new Electron.ClipboardItem({ "image/png": png })]);
  }

  private async click(tab: Tab, arg: unknown): Promise<boolean> {
    const page = tab.view.webContents;
    const usable = () => this.view.visible === tab && !tab.group.owner && !page.isDestroyed();
    const point = usable() && this.view.pagePoint(tab, arg);
    if (!point) return false;
    const { enter } = arg as { enter?: boolean };
    if (!enter) await callPage(page, "armClick").catch(() => {});
    if (!usable()) return false;
    page.sendInputEvent({ type: "mouseMove", ...point });
    page.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
    page.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1 });
    const keep = !!enter || await callPage(page, "clickResult").catch(() => false) === true;
    if (!usable()) return false;
    if (keep) page.focus();
    else AppWindow.win?.webContents.focus();
    return keep;
  }

  private async find(tab: Tab, text: string, forward: boolean, origin: unknown) {
    const page = tab.view.webContents;
    if (tab.search !== text) {
      tab.search = text;
      this.owner.publish();
    }
    if (!text) return page.stopFindInPage("clearSelection");
    const point = this.view.visible === tab ? this.view.pagePoint(tab, origin) : undefined;
    if (point) {
      await callPage(page, "placeCaret", point, page.getZoomFactor()).catch(() => {});
    }
    await callPage(page, "snapshotScroll").catch(() => {});
    if (!page.isDestroyed()) page.findInPage(text, { forward, findNext: !!point });
  }

  private async scroll(tab: Tab, arg: object) {
    const page = tab.view.webContents;
    const { direction, point } = arg as { direction?: unknown; point?: unknown };
    const at = this.view.pagePoint(tab, point);
    if (!at) return;
    const size = direction === "u" || direction === "d"
      ? await callPage(page, "scrollSize", at, direction, page.getZoomFactor()).catch(() => tab.view.getBounds().height) : 0;
    const delta = scrollDelta(String(direction), size);
    if (delta && this.view.visible === tab && !tab.group.owner) {
      page.sendInputEvent({ type: "mouseWheel", ...at, deltaX: -delta.x || 0, deltaY: -delta.y || 0 });
    }
  }
}
