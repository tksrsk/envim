import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  main: {
    build: {
      lib: {
        entry: "main/index.ts",
      }
    }
  },
  preload: {
    build: {
      lib: {
        entry: { index: "preload/index.ts", browser: "preload/browser.ts", overlay: "preload/overlay.ts" },
      }
    }
  },
  renderer: {
    build: {
      rollupOptions: {
        input: "index.html",
      },
    },
    root: ".",
    plugins: [react()],
  }
});
