import * as Electron from "electron";
import { addAbortListener } from "events";

import { browserTabs } from "main/browser/tabs";

export function webOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (["http:", "https:"].includes(parsed.protocol)) return parsed.origin;
  } catch {}
  return undefined;
}

interface SharedTab {
  id: number;
  guest: Electron.WebContents;
  detach: () => void;
}

export class SharedBrowser {
  private readonly tabs = new Map<number, SharedTab>();

  constructor(private readonly workspace: string, private readonly onRelease?: (guest: Electron.WebContents) => void,
    private readonly onShare?: (guest: Electron.WebContents) => void) {}

  async open(url: unknown, signal: AbortSignal): Promise<Electron.WebContents> {
    const destination = typeof url === "string" ? url.trim() : "";
    if (!/^https?:\/\//i.test(destination)) {
      throw new Error("Provide an absolute HTTP or HTTPS URL.");
    }
    const parsed = new URL(destination);
    signal.throwIfAborted();

    const openSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const opening = browserTabs.open(parsed.href, false);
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
    if (!this.shareable(guest)) throw new Error("This tab is shared with another workspace.");
    if (!this.tabs.has(guestId)) {
      const close = () => this.revoke(guestId);
      this.tabs.set(guestId, { id: guestId, guest,
        detach: () => guest.removeListener("destroyed", close),
      });
      guest.once("destroyed", close);
      this.onShare?.(guest);
      browserTabs.setOwner(guestId, this.workspace);
    }
  }

  revoke(guestId?: number): void {
    for (const tab of [...this.tabs.values()]) {
      if (guestId !== undefined && tab.id !== guestId) continue;

      this.onRelease?.(tab.guest);
      this.tabs.delete(tab.id);
      tab.detach();
      browserTabs.setOwner(tab.id, undefined);
    }
  }

  owns(guest: Electron.WebContents): boolean {
    return !guest.isDestroyed() && browserTabs.owner(guest.id) === this.workspace;
  }

  shareable(guest: Electron.WebContents): boolean {
    return browserTabs.has(guest.id) && [undefined, this.workspace].includes(browserTabs.owner(guest.id));
  }

  has(guestId: number): boolean {
    const tab = this.tabs.get(guestId);
    return !!tab && this.owns(tab.guest) && !!webOrigin(tab.guest.getURL());
  }

  private liveTabs(): SharedTab[] {
    return [...this.tabs.values()].filter(tab => this.owns(tab.guest) && webOrigin(tab.guest.getURL()));
  }

  guests(): Electron.WebContents[] {
    return this.liveTabs().map(tab => tab.guest);
  }
}
