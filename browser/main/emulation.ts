import type * as Electron from "electron";
import { devices, type BrowserContextOptions } from "playwright-core";

import type { IBrowserViewport } from "envim/shared/common/types/browser";

import { acquireDebugger } from "envim/browser/main/debugger";

const emulatedViewports = new WeakMap<Electron.WebContents, IBrowserViewport>();
const configuringDevices = new WeakSet<Electron.WebContents>();
const deviceCleanup = new WeakMap<Electron.WebContents, () => Promise<void>>();
let onChange = () => {};

// The tabs show the emulated viewport, so they have to know when it changes.
export function onViewportChange(callback: () => void): void {
  onChange = callback;
}

export function emulatedViewport(guest: Electron.WebContents): IBrowserViewport | null {
  return emulatedViewports.get(guest) ?? null;
}

export async function resetViewport(guest: Electron.WebContents): Promise<void> {
  const cleanup = deviceCleanup.get(guest)?.();
  const viewport = emulatedViewports.get(guest);
  emulatedViewports.delete(guest);
  if (viewport && !guest.isDestroyed()) {
    if (!viewport.device) guest.disableDeviceEmulation();
    onChange();
  }
  await cleanup;
}

export function isConfiguringViewport(guest: Electron.WebContents): boolean {
  return configuringDevices.has(guest);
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

export async function emulateViewport(guest: Electron.WebContents, viewport: IBrowserViewport, alive: () => boolean): Promise<void> {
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
    onChange();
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
