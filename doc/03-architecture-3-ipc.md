# 3.3 IPC: Communication Between main, renderer, and Neovim

## Overview

Envim consists of three main cooperating processes:
- **main process**: Electron's main Node.js process. Serves as orchestrator and IPC hub; adapts/neutralizes events and state among all processes.
- **renderer process**: Electron renderer, running the React UI. Handles all user-facing interactions and visual feedback.
- **Neovim process**: Runs the real editor (local, remote, Docker, etc). Communicates with main via msgpack-RPC (rpcnotify, rpcrequest).

These processes communicate exclusively via clearly defined IPC event channels. Every cross-process communication is event-driven, strongly namespaced, and passes JSON-serializable parameters.

## Communication Channels & Roles

### main ⇔ renderer
- **Bidirectional** (UI events, state, requests, and notifications)
- **Mechanisms:**
    - `Emit.send(event, ...args)`: main→renderer. Immediate event relay (e.g., update UI state).
    - `Emit.update(event, isAsync, ...args)`: main→renderer. Skipped when the arguments are those of the last time; with `isAsync`, sent at most every 200 ms.
    - Renderer→main uses Electron IPC and context bridge (UI actions, user input, setting changes, etc). `Emit.send` of the renderer returns a promise with the answer. A failed call shows a notification and answers `undefined`.
    - `Emit.share(event, ...args)` does not cross processes: it calls the handlers in the same process. In main it returns the first truthy answer.
- **Main role:** All renderer-side events or UI state relays go through main for validation, orchestration, or forwarding (e.g. to Neovim).

### main ⇔ Neovim
- **Bidirectional** (neovim state, UI sync, commands, hooks)
- **Mechanisms:**
    - **main→Neovim:** the RPC client of the `neovim` package, wrapped by `neovim/main/rpc.ts`. The Lua functions (`envim_*`) are loaded from `lua/` by `neovim/main/luafunctions.ts`.
    - **Neovim→main:** Lua `rpcnotify`, or `rpcrequest` for pasting from the clipboard, with one of the names under [Lua](#lua).
- **Main role:** Fully marshals Neovim-side state/events and synchronizes with renderer as needed for UI reflection.

## Process Diagram

```
+-------------------+      IPC (Emit.send/update)      +----------------+      msgpack-RPC      +-------------------+
|  Renderer (UI)    | <==============================> |   Main Process  | <==================> |      Neovim       |
| (React, Electron) |                                  | (Electron)      |                     | (Native, Lua)      |
+-------------------+                                  +----------------+                     +-------------------+
```
- The renderer never directly talks to Neovim; all communication goes through the main process.
- Main handles protocol conversion, event naming policy, event relay, and feature integration.

## Event Definitions

Every event is defined once, in the file of its feature under `shared/common/events/`. The definition carries the name, the kind, the range, and the types of the arguments and of the answer. `Emit` takes only definitions, so a wrong name or argument is a type error.

```ts
export const appEvents = {
  request: {
    themeSet: request<[theme?: Theme], Theme>("app:theme:set"),
  },
};

Emit.send(appEvents.request.themeSet, "dark");
```

- **Name:** `scope:domain:action`. The scope is the feature, the domain is singular, and words are joined by hyphens. Requests use a verb (`browser:tab:open`), notices a past participle (`acp:session:updated`), and the answer of a form is `reply` (`app:preset:reply`).
- **Kind:**

| Kind | Direction |
|---|---|
| request | renderer → main, with an answer |
| internal | inside main |
| notice | main → renderer |
| local | inside the renderer |
| page | between main and the preload of a web page or of the overlay |
| dom | a DOM event inside the renderer |
| lua | Neovim → main |

- **Range:** a `workspace` event belongs to one Neovim workspace. `WorkspaceEmit` puts the id of the workspace before the name. A `global` event belongs to the application.
- **Id:** events of one tab or grid end with its id (`:<id>`), added with `withId`.
- `internal` events are registered like requests, so the renderer could technically call them by name. The types refuse it.

To add an event, add a definition, and a handler named `on<Scope><Domain><Action>`. `tests/event-names.test.cjs` checks the names, and that nothing uses a bare string.

## Events

The arguments and answers are in the definitions.

### app

| Kind | Range | Events |
|---|---|---|
| request | global | `app:pointer:click`, `app:selection:copy`, `app:window:init`, `app:setting:save`, `app:preset:reply`, `app:theme:set` |
| internal | global | `app:theme:sync` |
| notice | global | `app:window:resized`, `app:setting:changed`, `app:state:changed`, `app:theme:changed`, `app:notification:added`, `app:notification:resolved`, `app:form:requested` |
| local | workspace | `app:workspace-form:requested`, `app:debug-filter:reply` |
| local | global | `app:bookmark:reply`, `app:ipc:traced` |
| dom | - | `app:dialog:changed`, `app:menu:changed` |

`app:notification:added` carries the notification of an agent, of Neovim or of the application. When the request comes from a subagent, `sessionId` and `name` are those of its parent, and `childSessionId`, `childName` and `childRequest` (`permission` or `input`) tell which subagent asks and for what. `app:notification:resolved` carries the workspace id, the id of the parent and the id of the subagent. Main sends it once no permission and no question of that subagent is pending, also when the parent is gone already. The renderer removes the notification of that workspace and subagent and ignores the id of the parent.

### neovim

| Kind | Range | Events |
|---|---|---|
| request | global | `neovim:connection:open` |
| request | workspace | `neovim:api:call`, `neovim:command:run`, `neovim:function:call`, `neovim:input:send`, `neovim:mouse:send`, `neovim:ui:attach`, `neovim:option:set`, `neovim:window:move`, `neovim:grid:activate`, `neovim:grid:resize` |
| internal | global | `neovim:command:forward`, `neovim:lua:forward` |
| internal | workspace | `neovim:cwd:sync`, `neovim:lua:call`, `neovim:lua:load` |
| notice | workspace | `neovim:cwd:changed`, `neovim:highlight:changed`, `neovim:window:updated`, `neovim:grid:cleared:<id>`, `neovim:grid:flushed:<id>`, `neovim:cursor:moved`, `neovim:mode:changed`, `neovim:tabline:updated`, `neovim:option:changed`, `neovim:busy:changed`, `neovim:menu:updated`, `neovim:cmdline:shown`, `neovim:cmdline-cursor:moved`, `neovim:cmdline-special:shown`, `neovim:cmdline-block:shown`, `neovim:cmdline-block:hidden`, `neovim:popupmenu:shown`, `neovim:popupmenu:selected`, `neovim:popupmenu:hidden`, `neovim:message:shown`, `neovim:message-history:added`, `neovim:message-mode:changed`, `neovim:message-command:changed`, `neovim:message-ruler:changed` |
| local | workspace | `neovim:drag:changed` |

### acp

| Kind | Range | Events |
|---|---|---|
| request | workspace | `acp:agent:start`, `acp:agent:stop`, `acp:auth:authenticate`, `acp:auth:logout`, `acp:elicitation:reply`, `acp:permission:reply`, `acp:follow:toggle`, `acp:background:cancel`, `acp:prompt:send`, `acp:prompt:cancel`, `acp:quota:refresh`, `acp:registry:list`, `acp:session:create`, `acp:session:switch`, `acp:session:reply`, `acp:config:set` |
| internal | workspace | `acp:stdout:received`, `acp:agent:exited`, `acp:terminal:received`, `acp:terminal:exited` |
| notice | workspace | `acp:status:changed`, `acp:session:updated`, `acp:message:added`, `acp:message:replaced`, `acp:message:cleared`, `acp:file:added` |
| local | workspace | `acp:prompt-form:requested`, `acp:prompt-form:reply`, `acp:subagent:view`, `acp:setting:reply` |

The requests `acp:permission:reply`, `acp:elicitation:reply` and `acp:prompt:cancel` answer a boolean, like `acp:prompt:send`. `true` means that main answered a pending request or asked the agent to cancel. `false` means that nothing was found to answer or to cancel. The rows of the subagents use it to tell why an action did not work.

`acp:subagent:view` carries the id of a subagent and the id of its parent. It asks the panel of the workspace to show the conversation of the subagent. The panel keeps the request for ten seconds until the parent is the current session, and applies it only when the subagent is in the sessions and below the parent. It never leaves the renderer.

### browser

| Kind | Range | Events |
|---|---|---|
| request | global | `browser:tab:open`, `browser:tab:select`, `browser:tab:close`, `browser:tab:move`, `browser:tab:control`, `browser:group:move`, `browser:group:merge`, `browser:bounds:update`, `browser:device:list`, `browser:snapshot:take`, `browser:share:toggle`, `browser:login:reply:<id>`, `browser:certificate:reply:<id>`, `browser:password:list`, `browser:password:fill`, `browser:password:edit`, `browser:password:reply` |
| notice | global | `browser:surface:revealed`, `browser:password:changed`, `browser:focus:released:<id>`, `browser:element:picked:<id>`, `browser:search:matched:<id>`, `browser:password-menu:requested:<id>` |
| local | global | `browser:engine:reply` |
| page | - | `browser:page:call`, `browser:page:replied`, `browser:app:messaged`, `browser:pick:changed`, `browser:password:submitted`, `browser:password-field:changed`, `browser:password-mark:clicked`, `browser:password:filled` |

### navigation

| Kind | Range | Events |
|---|---|---|
| page | - | `navigation:overlay:update`, `navigation:overlay:changed`, `navigation:page-hint:changed` |
| dom | - | `navigation:page-hint:requested`, `navigation:hint:requested`, `navigation:hint:targeted`, `navigation:hint:dismissed` |

### Lua

Sent by the files in `lua/`:

`envim_clipboard`, `envim_setbackground`, `envim_openurl`, `envim_acp_stdout`, `envim_acp_exited`, `envim_acp_error`, `envim_acp_file_add`, `envim_acp_terminal_output`, `envim_acp_terminal_exit`, `envim_mcp_open`, `envim_mcp_data`, `envim_mcp_close`

## Examples

### Neovim changes its background

1. `lua/autocmd.lua` notifies `envim_setbackground`.
2. `neovim/main/rpc.ts` receives it and shares `app:theme:set` inside main.
3. `app/main/controller.ts` sets the theme of the window and sends `app:theme:changed` to the renderer.

### The user presses a key

1. `neovim/renderer/input.tsx` sends `neovim:input:send` of its workspace.
2. `neovim/main/workspace.ts` passes the input to Neovim.
3. Neovim answers with redraw events. `neovim/main/rpc.ts` turns them into `neovim:grid:flushed:<id>` and the other notices.

### An MCP app sends a message

1. The app runs in a sandboxed frame of a browser tab. `browser/preload/appframe.ts` passes what it posts to main with `browser:app:messaged`.
2. `mcp/main/apptab.ts` shares `acp:prompt:send` for the session that called the tool of the app.
3. The app gets the answer with `browser:page:call`.

## Design Notes / Caveats

- **One-way Only:** Renderer/Neovim never talk directly; all cross-process traffic is strictly marshaled via main
- **Update Optimization:** Use `Emit.update` rather than `Emit.send` for frequent state changes (internal caching)
- **Error Handling:** Errors of a handler propagate to the sender; there are no retries at this layer
- **Sandboxed preloads:** A preload cannot load another output file, so each of the three entries in `electron.vite.config.ts` is bundled on its own

## Renamed Events

The names before the code was divided by feature, and the ones that replaced them:

| Old name | New name |
|---|---|
| `app:click` | `app:pointer:click` |
| `app:init` | `app:window:init` |
| `app:setting` | `app:setting:save` |
| `app:theme:native` | `app:theme:sync` |
| `app:form:preset:delete` | `app:preset:reply` |
| `neovim:command` | `neovim:command:forward` |
| `neovim:connect` | `neovim:connection:open` |
| `neovim:lua` | `neovim:lua:forward` |
| `neovim:theme` | `app:theme:set` |
| `browser:open` | `browser:tab:open` |
| `browser:tabs:select` | `browser:tab:select` |
| `browser:tabs:close` | `browser:tab:close` |
| `browser:groups:move` | `browser:group:move` |
| `browser:groups:merge` | `browser:group:merge` |
| `browser:tab:command` | `browser:tab:control` |
| `browser:devices` | `browser:device:list` |
| `browser:snapshot` | `browser:snapshot:take` |
| `browser:form:login:<id>` | `browser:login:reply:<id>` |
| `browser:form:cert:<id>` | `browser:certificate:reply:<id>` |
| `browser:passwords:list` | `browser:password:list` |
| `browser:password:form` | `browser:password:reply` |
| `neovim:api` | `neovim:api:call` |
| `neovim:command` | `neovim:command:run` |
| `neovim:cwd` (inside main) | `neovim:cwd:sync` |
| `neovim:function` | `neovim:function:call` |
| `neovim:input` | `neovim:input:send` |
| `neovim:lua` | `neovim:lua:call` |
| `neovim:luafile` | `neovim:lua:load` |
| `neovim:mouse` | `neovim:mouse:send` |
| `neovim:ui:option` | `neovim:option:set` |
| `neovim:ui:position` | `neovim:window:move` |
| `neovim:ui:grid:ready` | `neovim:grid:activate` |
| `neovim:ui:resize` | `neovim:grid:resize` |
| `acp:elicitation:response` | `acp:elicitation:reply` |
| `acp:permission:response` | `acp:permission:reply` |
| `acp:registry` | `acp:registry:list` |
| `acp:session:config` | `acp:config:set` |
| `acp:session:action` | `acp:session:reply` |
| `acp:stdout` | `acp:stdout:received` |
| `acp:exited` | `acp:agent:exited` |
| `acp:terminal:output` | `acp:terminal:received` |
| `acp:terminal:exit` | `acp:terminal:exited` |
| `app:resize` | `app:window:resized` |
| `app:setting` | `app:setting:changed` |
| `app:state` | `app:state:changed` |
| `app:theme` | `app:theme:changed` |
| `app:notification` | `app:notification:added` |
| `app:form:open` | `app:form:requested` |
| `browser:surface:show` | `browser:surface:revealed` |
| `browser:focus-normal:<id>` | `browser:focus:released:<id>` |
| `browser:element-picked:<id>` | `browser:element:picked:<id>` |
| `browser:found:<id>` | `browser:search:matched:<id>` |
| `browser:passwords` | `browser:password:changed` |
| `browser:password:menu:<id>` | `browser:password-menu:requested:<id>` |
| `acp:session:update` | `acp:session:updated` |
| `acp:message:replace` | `acp:message:replaced` |
| `acp:messages:reset` | `acp:message:cleared` |
| `acp:file:add` | `acp:file:added` |
| `neovim:cwd` (to the renderer) | `neovim:cwd:changed` |
| `neovim:ui:highlight:set` | `neovim:highlight:changed` |
| `neovim:ui:window:position` | `neovim:window:updated` |
| `neovim:ui:grid:clear:<id>` | `neovim:grid:cleared:<id>` |
| `neovim:ui:grid:flush:<id>` | `neovim:grid:flushed:<id>` |
| `neovim:ui:grid:cursor` | `neovim:cursor:moved` |
| `neovim:ui:mode:change` | `neovim:mode:changed` |
| `neovim:ui:tabline:update` | `neovim:tabline:updated` |
| `neovim:ui:option:set` | `neovim:option:changed` |
| `neovim:ui:busy` | `neovim:busy:changed` |
| `neovim:ui:menu:update` | `neovim:menu:updated` |
| `neovim:ui:cmdline:show` | `neovim:cmdline:shown` |
| `neovim:ui:cmdline:cursor` | `neovim:cmdline-cursor:moved` |
| `neovim:ui:cmdline:special` | `neovim:cmdline-special:shown` |
| `neovim:ui:cmdline:blockshow` | `neovim:cmdline-block:shown` |
| `neovim:ui:cmdline:blockhide` | `neovim:cmdline-block:hidden` |
| `neovim:ui:popupmenu:show` | `neovim:popupmenu:shown` |
| `neovim:ui:popupmenu:select` | `neovim:popupmenu:selected` |
| `neovim:ui:popupmenu:hide` | `neovim:popupmenu:hidden` |
| `neovim:ui:messages:show` | `neovim:message:shown` |
| `neovim:ui:messages:history` | `neovim:message-history:added` |
| `neovim:ui:messages:mode` | `neovim:message-mode:changed` |
| `neovim:ui:messages:command` | `neovim:message-command:changed` |
| `neovim:ui:messages:ruler` | `neovim:message-ruler:changed` |
| `ui:drag` | `neovim:drag:changed` |
| `form:open` | `app:workspace-form:requested` |
| `acp:prompt:context` | `acp:prompt-form:requested` |
| `acp:setting:save` | `acp:setting:reply` |
| `debug:filter` | `app:debug-filter:reply` |
| `app:form:bookmark:save` | `app:bookmark:reply` |
| `app:form:searchengine:save` | `browser:engine:reply` |
| `debug` | `app:ipc:traced` |
| `envim:overlay` | `navigation:overlay:update` |
| `envim:draw` | `navigation:overlay:changed` |
| `envim:page-hints` | `navigation:page-hint:changed` |
| `envim:page-pick` | `browser:pick:changed` |
| `envim:page:call` | `browser:page:call` |
| `envim:page:reply` | `browser:page:replied` |
| `envim:password:submit` | `browser:password:submitted` |
| `envim:password:fields` | `browser:password-field:changed` |
| `envim:password:menu` | `browser:password-mark:clicked` |
| `envim:password:filled` | `browser:password:filled` |
| `envim:ui-hints` | `navigation:page-hint:requested` |
| `envim:show-hints` | `navigation:hint:requested` |
| `envim:hint-target` | `navigation:hint:targeted` |
| `envim:hint-close` | `navigation:hint:dismissed` |
| `envim:dialog-change` | `app:dialog:changed` |
| `envim:menu-layout` | `app:menu:changed` |

`console:log` was removed without a replacement, and so were the events of MCP apps when these moved to browser tabs. These names did not change: `browser:tab:move`, `browser:bounds:update`, `browser:share:toggle`, `browser:password:fill`, `browser:password:edit`, `neovim:ui:attach`, `acp:agent:start`, `acp:agent:stop`, `acp:auth:authenticate`, `acp:auth:logout`, `acp:follow:toggle`, `acp:background:cancel`, `acp:prompt:send`, `acp:prompt:cancel`, `acp:quota:refresh`, `acp:session:create`, `acp:session:switch`, `acp:status:changed`, `acp:message:added`. The Lua names did not change either.
