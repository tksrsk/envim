import type * as Electron from "electron";
import { devices, type BrowserContextOptions } from "playwright-core";

import type { IBrowserViewport } from "common/interface";

import { acquireDebugger } from "main/browser/mcp/cdp";
import { runInPage } from "main/browser/mcp/inject";
import { browserTabs } from "main/browser/tabs";

const MAX_VIEWPORT_SIZE = 4096;

export const browserViewportTool = {
  name: "browser_viewport",
  description: "Measure a shared tab's viewport in CSS pixels, set a size or Playwright device preset, or reset to the default.",
  inputSchema: {
    type: "object" as const,
    properties: {
      tab: { type: "integer", description: "Shared tab ID. Defaults to the selected tab." },
      width: { type: "integer", minimum: 1, maximum: MAX_VIEWPORT_SIZE, description: "Emulated width in CSS pixels. Requires height." },
      height: { type: "integer", minimum: 1, maximum: MAX_VIEWPORT_SIZE, description: "Emulated height in CSS pixels. Requires width." },
      device: { type: "string", enum: Object.keys(devices), description: "Device preset. Omit width and height to use the preset dimensions." },
      reset: { type: "boolean", description: "Restore the default viewport. Omit width, height and device when true." },
    },
  },
};

const emulatedViewports = new WeakMap<Electron.WebContents, IBrowserViewport>();
const configuringDevices = new WeakSet<Electron.WebContents>();
const deviceCleanup = new WeakMap<Electron.WebContents, () => Promise<void>>();

export function emulatedViewport(guest: Electron.WebContents): IBrowserViewport | null {
  return emulatedViewports.get(guest) ?? null;
}

export async function resetViewport(guest: Electron.WebContents): Promise<void> {
  const cleanup = deviceCleanup.get(guest)?.();
  const viewport = emulatedViewports.get(guest);
  emulatedViewports.delete(guest);
  if (viewport && !guest.isDestroyed()) {
    if (!viewport.device) guest.disableDeviceEmulation();
    browserTabs.publish();
  }
  await cleanup;
}

async function enableDevice(guest: Electron.WebContents, device: string, width: number, height: number): Promise<void> {
  const preset: typeof devices[string] & Pick<BrowserContextOptions, "screen"> = devices[device];
  const { screen, deviceScaleFactor, isMobile, hasTouch, userAgent } = preset;
  const debuggerClient = guest.debugger;

  const { send, release } = acquireDebugger(guest);
  const onDetach = () => void resetViewport(guest);
  const cleanup = async () => {
    deviceCleanup.delete(guest);
    debuggerClient.removeListener("detach", onDetach);
    try {
      if (!guest.isDestroyed() && debuggerClient.isAttached()) {
        await Promise.allSettled([
          send("Emulation.clearDeviceMetricsOverride"),
          send("Emulation.setTouchEmulationEnabled", { enabled: false }),
          send("Emulation.setUserAgentOverride", { userAgent: "" }),
        ]);
      }
    } finally {
      release();
    }
  };
  deviceCleanup.set(guest, cleanup);
  debuggerClient.once("detach", onDetach);

  try {
    const results = await Promise.allSettled([
      send("Emulation.setDeviceMetricsOverride", {
        width, height, screenWidth: screen?.width ?? width, screenHeight: screen?.height ?? height,
        deviceScaleFactor, mobile: isMobile,
      }),
      send("Emulation.setTouchEmulationEnabled", { enabled: hasTouch, maxTouchPoints: hasTouch ? 5 : 1 }),
      send("Emulation.setUserAgentOverride", { userAgent }),
    ]);
    const failure = results.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
    if (deviceCleanup.get(guest) !== cleanup) throw new Error("Device emulation was interrupted.");
  } catch (error) {
    if (deviceCleanup.get(guest) === cleanup) await cleanup();
    throw error;
  }
}

async function emulateViewport(guest: Electron.WebContents, viewport: IBrowserViewport, alive: () => boolean): Promise<void> {
  const { device, style: { width, height } } = viewport;
  if (configuringDevices.has(guest)) throw new Error("A viewport change is in progress. Try again.");
  configuringDevices.add(guest);
  try {
    if (device || deviceCleanup.has(guest)) await resetViewport(guest);
    if (!alive()) throw new Error(`The viewport change on tab ${guest.id} was interrupted.`);
    if (device) {
      await enableDevice(guest, device, width, height);
      if (!alive() || !deviceCleanup.has(guest)) throw new Error(`The viewport change on tab ${guest.id} was interrupted.`);
    } else {
      guest.enableDeviceEmulation({
        screenPosition: "desktop",
        screenSize: { width: 0, height: 0 },
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        viewSize: { width, height },
        scale: 1,
      });
    }
    emulatedViewports.set(guest, viewport);
    browserTabs.publish();
  } catch (error) {
    if (device) await resetViewport(guest);
    throw error;
  } finally {
    configuringDevices.delete(guest);
  }
}

export function viewportDevices(): string[] {
  return Object.keys(devices);
}

export async function emulateDevice(guest: Electron.WebContents, device: string | null): Promise<void> {
  if (!device) return resetViewport(guest);
  if (Object.hasOwn(devices, device)) await emulateViewport(guest, { device, style: { ...devices[device].viewport } }, () => !guest.isDestroyed());
}

export class BrowserViewports {
  constructor(private readonly isShared: (id: number) => boolean) {}

  async apply(guest: Electron.WebContents, params: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!this.isShared(guest.id)) throw new Error(`Tab ${guest.id} is no longer available to this session.`);

    const { device, reset = false } = params;
    if (typeof reset !== "boolean") throw new Error("Reset must be a boolean.");
    if (device !== undefined && (typeof device !== "string" || !Object.hasOwn(devices, device))) {
      throw new Error("Choose a device name from the viewport tool schema.");
    }
    if (configuringDevices.has(guest)) throw new Error("A viewport change is in progress. Try again.");
    if (reset) {
      if (params.width !== undefined || params.height !== undefined || device !== undefined) {
        throw new Error("Omit width, height and device when resetting the viewport.");
      }
      await resetViewport(guest);
    } else if (device || params.width !== undefined || params.height !== undefined) {
      const preset = device && params.width === undefined && params.height === undefined ? devices[device].viewport : undefined;
      const width = preset?.width ?? params.width;
      const height = preset?.height ?? params.height;
      if (typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > MAX_VIEWPORT_SIZE ||
          typeof height !== "number" || !Number.isInteger(height) || height < 1 || height > MAX_VIEWPORT_SIZE) {
        throw new Error(`Width and height must both be integers between 1 and ${MAX_VIEWPORT_SIZE}.`);
      }

      await emulateViewport(guest, { device, style: { width, height } }, () => {
        signal.throwIfAborted();
        return this.isShared(guest.id);
      });
    }

    const url = guest.getURL();
    const size = await runInPage<{ width: number; height: number; devicePixelRatio: number; maxTouchPoints: number }>(guest,
      "({ width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio, maxTouchPoints: navigator.maxTouchPoints })");
    signal.throwIfAborted();
    if (!this.isShared(guest.id) || guest.getURL() !== url) {
      throw new Error(`Tab ${guest.id} changed while its viewport was measured. Try again.`);
    }
    const viewport = emulatedViewports.get(guest);
    const emulation = viewport ? { ...viewport.style, device: viewport.device } : null;
    return { tab: guest.id, url, title: guest.getTitle(), ...size, emulation };
  }
}
