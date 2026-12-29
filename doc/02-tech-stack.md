# Technical Stack

Envim is developed with the following major technologies and dependencies:

## Main Languages and Frameworks
- **TypeScript**: Used throughout the codebase for type safety and maintainability.
- **React**: Used in the renderer process to build user interface components.
- **Electron**: Provides desktop app capabilities, integrating Node.js and supporting cross-platform execution.

## Core Dependencies
- **Neovim** (`neovim` NPM package): For launching and controlling Neovim processes and enabling IPC communication.
- **dockerode**: Manages Docker containers to run Neovim in isolated environments.
- **ssh2**: Enables remote Neovim operation via SSH connections.
- **@agentclientprotocol/sdk**: Talks to coding agents over the Agent Client Protocol (ACP), versions 1 and 2.
- **@modelcontextprotocol/***: Serves the MCP tools of Envim to the agents, relays the configured MCP servers, and connects MCP apps in browser tabs to them.
- **playwright-core / @playwright/mcp**: Let the agents drive the built-in browser.
- **Mantine** (`@mantine/core`): UI components of the renderer.
- **zod**: Validates the settings and the values of forms.
- **fuzzysort**: Fuzzy search in menus and slash commands.
- **mime-types**: Content types of the files that are shown from the Neovim side.

## Build and Development Tools
- **vite / electron-vite**: Fast development server and build tool for Node/Electron and web contexts.
- **typescript**: Type checking and code compilation.
- **eslint** (with `typescript-eslint`): Linting. It also refuses imports against the dependency direction, see `doc/04-directory-structure.md`.
- **sass**: SCSS pre-processing for styling.
- **electron-builder**: Packaging and distribution for platform-specific builds.
- **node --test** with `jsdom`: Tests, run with `node --test tests/*.test.cjs`. The Lua tests run in a headless Neovim.

## Supported Platforms
- Linux, macOS, and Windows

## Additional Libraries
- **react-dom, react-markdown, rehype-highlight, remark-gfm**: For UI rendering, Markdown display, and code highlighting.
- Type definitions and helper libraries for Electron, React, and IPC integration as required.

## Requirements
- The latest stable version of **Neovim** must be available on the local system, as a remote server (using the Neovim RPC protocol), or accessible via Docker or SSH.
- **Node.js** is required to build and run from source.

> All package versions, dependencies, and commands are managed by `package.json` and `package-lock.json` to ensure reproducible builds.
