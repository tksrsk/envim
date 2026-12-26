# 3.2 Data Structures

Envim defines the types that its processes and features share in `shared/common/`, primarily for data passed between the Electron main process and the React renderer process, as well as for serialization/deserialization to and from the connected Neovim instance.

**Design Rule:**
If there is no existing type definition for a shared structure in a library, Envim defines it in `shared/common/types/`, in the file of its feature. If type definitions exist upstream (provided by an external library), Envim re-uses those instead of duplication. Types that only one feature uses stay in that feature, without the `I` prefix.

| Interface Name       | File                             | Purpose / Description                                                                                 |
|----------------------|----------------------------------|-------------------------------------------------------------------------------------------------------|
| ISetting             | `shared/common/setting.ts`       | Settings: connection, font and display, bookmarks, search engines, agents, MCP servers, presets, Neovim options |
| IFormRequest         | `shared/common/schema.ts`        | A form to show, and the event that gets its answer                                                    |
| IOverlayState        | `shared/common/overlay.ts`       | What the overlay window draws: the cursor, hints and picked elements                                  |
| IPageApi             | `shared/common/pageapi.ts`       | The functions that main calls in the preload of a web page                                            |
| INotification        | `shared/common/types/app.ts`     | A notification of an agent, of Neovim or of the application                                           |
| IAppState            | `shared/common/types/app.ts`     | The state that main shares with the renderer: workspaces, current workspace, browser                  |
| IWindow              | `shared/common/types/neovim.ts`  | Editor window info: geometry, z-order, visibility                                                     |
| ICell                | `shared/common/types/neovim.ts`  | Grid cell description: row/column, text, highlight, width                                             |
| IScroll              | `shared/common/types/neovim.ts`  | Grid/buffer scroll position, viewport size                                                            |
| IHighlight           | `shared/common/types/neovim.ts`  | Highlight/decorator attributes: colors, font styles, links                                            |
| ITab                 | `shared/common/types/neovim.ts`  | Tab state: name, buffer id, activation flag                                                           |
| IBuffer              | `shared/common/types/neovim.ts`  | Buffer info: name, id, active status                                                                  |
| IMessage             | `shared/common/types/neovim.ts`  | General message/notification: type, highlighted spans                                                 |
| IMode                | `shared/common/types/neovim.ts`  | Cursor/editor mode state: shape, id, name, short name                                                 |
| IMenu                | `shared/common/types/neovim.ts`  | Menus: popup/context, items, mappings, submenu hierarchy                                              |
| IPermissionRequest   | `shared/common/types/acp.ts`     | What an agent asks permission for                                                                     |
| IElicitationRequest  | `shared/common/types/acp.ts`     | A question of an agent, answered with a form or a page                                                |
| IAcpSession          | `shared/common/types/acp.ts`     | A session of an agent (ACP): id, name, activity, commands, options, plan                              |
| IAcpStatus           | `shared/common/types/acp.ts`     | The connection to the agent (ACP): status, current session, authentication, quota                     |
| IAcpRegistryAgent    | `shared/common/types/acp.ts`     | An agent that can be started, from the registry or the settings                                       |
| IAcpTerminalOutput   | `shared/common/types/acp.ts`     | The output of a terminal that an agent runs                                                           |
| IMcpApp              | `shared/common/types/mcp.ts`     | An app that an MCP tool shows in the agent panel                                                      |
| IBrowserState        | `shared/common/types/browser.ts` | All tab groups and the selected tab                                                                   |
| IBrowserGroup, IBrowserTab | `shared/common/types/browser.ts` | A tab group with its owner, and a tab: url, title, zoom, loading                                |
| IBrowserViewport     | `shared/common/types/browser.ts` | The device or size that a tab emulates                                                                |
| IBrowserTabCommand   | `shared/common/types/browser.ts` | What `browser:tab:control` can do with a tab                                                          |
| IBrowserPassword     | `shared/common/types/browser.ts` | A saved account of a site, without its password                                                       |

## State Ownership

Every state has one owner. Only the owner changes it; the others hold copies, which they replace when the owner says so.

| State | Owner | Copies | Changed by |
|---|---|---|---|
| Current session id | `Acp.state.sessionId` in main | `AppStateStore`, `AcpComponent`, the owner of a shared browser group | `Acp`, announced with events |
| Sessions and their activity | `Acp.sessions` in main | `AppStateStore` (id and name), `AcpComponent` | `Acp`, announced with events |
| ACP connection status | `Acp.state` in main | `AcpComponent` | only the changes in `acp/main/status.ts` |
| Workspaces and the current one | `Connection` in main | `AppStateStore`, `AppProvider` | `Connection`, when it connects and disconnects |
| Tabs and groups | `BrowserTabs` in main | `AppStateStore`, `AppProvider` | `BrowserTabs`, announced with events |
| Settings, with the wanted Neovim options | `Setting` in main | `AppProvider` | the renderer sends a change, and the result settles it |
| Options that Neovim really uses | Neovim; main only relays them | `EditorProvider`, which starts from the settings | only the notifications of Neovim |
| Working directory | `Workspace.cwd` in main | the Neovim tab line of each workspace, `AppProvider` (that of the last active one) | only the notifications of Neovim |

`AppStateStore` (`shared/main/state.ts`) is the container that is sent to the renderer, not an owner: `Connection` writes the workspaces, `Acp` the agent of a workspace, and `BrowserTabs` the browser.

**Settings.** The renderer shows a change at once and sends `app:setting:save`. Main answers with the settings it has, without the presets. Only the answer to the last change replaces what is shown. When saving fails, a notification appears and the shown values stay, as main keeps them too.

**ACP status.** `acp/main/status.ts` decides the next status from the current one and what happened. The adapters of both protocol versions only report what happened. In the renderer, only `acp/renderer/status.ts` compares the status and the activity.

## Saved Connections

`envim.json` holds the current settings and the presets. A connection there differs from the one in memory in two fields:

| Field | Content |
|---|---|
| path | The URI without its password and without the `pass` parameter |
| secret | The whole URI, encrypted with `safeStorage` of Electron, in base64. Only for SSH URIs that have credentials |

- `shared/main/secrets.ts` converts between the two forms. The encrypted values never leave main.
- Files with credentials in plain text are still read. The next save replaces them.
- Where the system offers no encryption, or only a fixed key (`basic_text` on Linux), new credentials are not saved. Encrypted values that are already in the file stay there, also when they cannot be read, until the preset is deleted or new credentials for the same destination are saved.
- The connection error, the list of presets and the debug view show `***` instead of the credentials (`shared/common/connectionuri.ts`).
