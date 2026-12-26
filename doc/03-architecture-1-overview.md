# 3.1 System Architecture Overview

Envim is structured with a frontend desktop application built on Electron and React, connected to a backend Neovim instance running either locally or on a remote server. The architecture is designed for flexibility and modularity, supporting multiple Neovim backend execution environments.

- The Electron application provides the user interface using React, mediating all interaction between the user and Neovim.
- The Neovim process can be launched by the client on the local machine, within a Docker container, over SSH, or connected as a remote Neovim server using its official RPC protocol.
- Communication between Electron (main/renderer) and Neovim occurs via IPC channels (stdio, sockets, etc), utilizing domain-specific TypeScript interfaces. The events are described in `doc/03-architecture-3-ipc.md`.

```
+-------------------+      IPC      +----------------+      IPC      +-------------------+
| Electron Renderer | <===========> | Electron Main  | <===========> |     Neovim        |
|   (React UI)      |               |  Process       |               |  (Local / Remote) |
+-------------------+               +----------------+               +-------------------+
```

This design enables:
- Seamless UI experience across platforms (Windows, macOS, Linux)
- Flexible connection management for various Neovim server locations and environments
- Extensibility for future backend or protocol integration

## Features

The code is divided by feature, and a feature may only use the ones after it:

`app` → `neovim` → `acp` → `mcp` → `browser` → `navigation` → `shared`

| Feature      | Role                                                                                             |
|--------------|--------------------------------------------------------------------------------------------------|
| `app`        | Starts the application: the window, the settings screen, the title bar, themes and notifications |
| `neovim`     | Connects to Neovim, and draws its grids, command line, messages and popup menu                   |
| `acp`        | Runs a coding agent over ACP: sessions, prompts, permissions, usage                              |
| `mcp`        | Offers MCP servers to the agents, and shows MCP apps                                             |
| `browser`    | The built-in browser: tabs, groups, passwords, and the tools with which agents drive it          |
| `navigation` | Normal mode, the cursor, hints and focus, in the window and in web pages                         |
| `shared`     | What several features need: the event definitions, settings, types, menus and forms              |

`doc/04-directory-structure.md` explains where the files go.

## Credentials

Passwords and passphrases of SSH connections are stored only encrypted, see `doc/03-architecture-2-datastructures.md`. No remote debugging port is opened.
