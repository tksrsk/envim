import { join } from "path";

import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";

const resolve = { alias: [{ find: /^envim\//, replacement: join(__dirname, "/") }] };

export default defineConfig({
  main: {
    resolve,
    build: {
      lib: {
        entry: "app/main/index.ts",
      }
    }
  },
  preload: {
    resolve,
    build: {
      // A sandboxed preload cannot load another output file, so nothing may be shared between the entries.
      isolatedEntries: true,
      externalizeDeps: false,
      rolldownOptions: {
        input: { index: "app/preload/index.ts", browser: "browser/preload/index.ts", overlay: "navigation/preload/overlay.ts" },
      },
    }
  },
  renderer: {
    resolve,
    build: {
      rollupOptions: {
        input: "index.html",
      },
    },
    root: ".",
    plugins: [react()],
  }
});
