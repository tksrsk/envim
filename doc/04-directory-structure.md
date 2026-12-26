# Directory Structure

This document outlines the directory structure of the Envim project and provides guidance on the role and placement of files.

## Root Structure

```
/
├── app/           # Start-up, window, settings screen, title bar, themes, fonts
├── neovim/        # Connection to Neovim and drawing of its UI
├── acp/           # Coding agents (Agent Client Protocol)
├── mcp/           # MCP servers and apps
├── browser/       # Built-in browser and its tools for agents
├── navigation/    # Normal mode, cursor, hints, focus
├── shared/        # Code that several features use
├── lua/           # Neovim side, loaded by neovim/main/
├── tests/         # Tests (node --test, and headless Neovim for Lua)
├── doc/           # Project documentation (includes this file)
├── assets/        # Application icon
├── screenshot/    # Images of the README
```

Each feature is divided by the process that runs the code:

- **main/**: Electron main process.
- **preload/**: preload scripts, of the window (`app/preload/index.ts`), of web pages (`browser/preload/index.ts`) and of the overlay (`navigation/preload/overlay.ts`).
- **renderer/**: React UI.
- **common/**: used by several processes. Only `shared/common/` and `navigation/common/` exist.

## Where to put a file

1. Find the feature it belongs to. Code that two or more features need goes to the lowest of them, or to `shared/`.
2. Put it in the directory of the process that runs it.
3. Keep a file under 500 lines. The only exception is `neovim/renderer/drawing/webgl.ts`, which does one thing.

## Dependencies

A feature may import itself and the features after it:

`app` → `neovim` → `acp` → `mcp` → `browser` → `navigation` → `shared`

- Imports of project files are always written as `envim/<feature>/<process>/...`, never with `../`.
- `main/`, `preload/` and `renderer/` do not import each other. All of them may import `common/`.
- When a lower feature has to reach a higher one, it uses an event (`doc/03-architecture-3-ipc.md`) or takes a callback.
- ESLint refuses the other directions. `tests/structure.test.cjs` checks that no import runs in a circle.

## Files with a fixed place

| Path | Content |
|---|---|
| `shared/common/events/` | The definitions of all events |
| `shared/common/types/` | The shared types, one file for each feature |
| `shared/common/setting.ts` | The schema of the settings |
| `shared/main/emit.ts`, `shared/renderer/emit.ts` | The two ends of the event system |
| `app/renderer/styles/` | SCSS stylesheets |
| `app/renderer/fonts/` | Font files, some of them built with the `Makefile` |
| `browser/main/tools/` | The tools that agents use to drive the browser |
