import type * as Electron from "electron";
import { devices } from "playwright-core";

import { emulatedViewport, emulateViewport, isConfiguringViewport, resetViewport } from "envim/browser/main/emulation";
import { runInPage } from "envim/browser/main/tools/inject";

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
    if (isConfiguringViewport(guest)) throw new Error("A viewport change is in progress. Try again.");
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
    const viewport = emulatedViewport(guest);
    const emulation = viewport ? { ...viewport.style, device: viewport.device } : null;
    return { tab: guest.id, url, title: guest.getTitle(), ...size, emulation };
  }
}
