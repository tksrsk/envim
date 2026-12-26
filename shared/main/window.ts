import type { BrowserWindow } from "electron";

// The window that Bootstrap opens. It has no value before the app is ready and after the window closes.
export class AppWindow {
  static win?: BrowserWindow;
}
