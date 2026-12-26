import * as Electron from "electron";
import { addAbortListener } from "events";

import { browserTabs, type BrowserOwner } from "envim/browser/main/tabs";

export function browsable(url: string): boolean {
  try {
    return ["http:", "https:", "file:", "about:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

interface SharedTab {
  id: number;
  guest: Electron.WebContents;
  detach: () => void;
}

export class SharedBrowser {
  private readonly tabs = new Map<number, SharedTab>();

  constructor(private readonly owner: BrowserOwner, private readonly onRelease?: (guest: Electron.WebContents) => void,
    private readonly onShare?: (guest: Electron.WebContents) => void) {}

  async open(url: unknown, signal: AbortSignal): Promise<Electron.WebContents> {
    const destination = typeof url === "string" ? url.trim() : "";
    if (!browsable(destination)) throw new Error("Provide an absolute HTTP, HTTPS, file, or about URL.");
    signal.throwIfAborted();

    const openSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const opening = browserTabs.open(new URL(destination).href, false);
    let listener: ReturnType<typeof addAbortListener>;
    const aborted = new Promise<never>((_, reject) => {
      listener = addAbortListener(openSignal, () => reject(openSignal.reason));
    });
    try {
      const guest = await Promise.race([opening, aborted]);
      openSignal.throwIfAborted();
      this.share(guest.id);
      return guest;
    } finally {
      listener![Symbol.dispose]();
    }
  }

  share(guestId: number): void {
    const guest = Electron.webContents.fromId(guestId);
    if (!guest || guest.isDestroyed() || !browserTabs.has(guestId)) throw new Error("The browser tab is unavailable.");
    if (!this.tabs.has(guestId)) {
      const close = () => this.revoke(guestId);
      this.tabs.set(guestId, { id: guestId, guest,
        detach: () => guest.removeListener("destroyed", close),
      });
      guest.once("destroyed", close);
      this.onShare?.(guest);
      browserTabs.assign(guestId, this.owner);
    }
  }

  revoke(guestId: number): void {
    const tab = this.tabs.get(guestId);
    if (!tab) return;

    this.onRelease?.(tab.guest);
    this.tabs.delete(guestId);
    tab.detach();
    browserTabs.assign(guestId, undefined);
  }

  close(): void {
    for (const { guest } of this.tabs.values()) guest.close();
  }

  owns(guest: Electron.WebContents): boolean {
    return !guest.isDestroyed() && browserTabs.owner(guest.id) === this.owner;
  }

  shareable(guest: Electron.WebContents): boolean {
    const owner = browserTabs.owner(guest.id);
    return browserTabs.has(guest.id) && (!owner || owner === this.owner);
  }

  has(guestId: number): boolean {
    const tab = this.tabs.get(guestId);
    return !!tab && this.owns(tab.guest) && browsable(tab.guest.getURL());
  }

  private liveTabs(): SharedTab[] {
    return [...this.tabs.values()].filter(tab => this.owns(tab.guest) && browsable(tab.guest.getURL()));
  }

  guests(): Electron.WebContents[] {
    return this.liveTabs().map(tab => tab.guest);
  }
}
