import { createRoot } from "react-dom/client";

import "@mantine/core/styles.layer.css";
import "envim/app/renderer/styles/index.scss";

import { AppProvider } from "envim/shared/renderer/appcontext";
import { AppComponent } from "envim/app/renderer/app";

declare global {
  interface Window {
    envimIPC: {
      overlay: (patch: Partial<import("envim/shared/common/overlay").IOverlayState>) => void,
      on: (event: string, callback: (...args: any[]) => void) => void,
      send: <T>(event: string, ...args: any[]) => Promise<T | undefined>,
    };
  }

  interface Navigator {
    windowControlsOverlay?: EventTarget & {
      getTitlebarAreaRect: () => DOMRect,
    };
  }
}

const element = document.getElementById("app");
element && createRoot(element).render(<AppProvider><AppComponent /></AppProvider>);
