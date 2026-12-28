import type { IBuffer, ICell, IHighlight, IMenu, IMessage, IMode, IScroll, ITab, IWindow } from "envim/shared/common/types/neovim";
import type { ISetting } from "envim/shared/common/setting";

import {
  internal, lua, request, workspaceInternal, workspaceLocal, workspaceNotice, workspaceNoticeWithId, workspaceRequest,
} from "envim/shared/common/events/define";

type Popupmenu = { items: { word: string; kind: string; menu: string }[]; selected: number; start: number; row: number; col: number; height: number; zIndex: number };
type LuaFunction = [name: string, args?: unknown[]];

export const neovimEvents = {
  request: {
    connectionOpen: request<[setting: ISetting, bookmark?: string]>("neovim:connection:open"),
    apiCall: workspaceRequest<[name: string, args: unknown[]], unknown>("neovim:api:call"),
    commandRun: workspaceRequest<[command: string], unknown>("neovim:command:run"),
    functionCall: workspaceRequest<[name: string, args?: unknown[]], unknown>("neovim:function:call"),
    inputSend: workspaceRequest<[input: string] | [key: "select", windowId: 0, tabId: number]
      | [key: ":" | "/" | "n" | "N" | "q", windowId: number, tabId?: number],
      number | "editor" | "normal">("neovim:input:send"),
    mouseSend: workspaceRequest<[gid: number, button: string, action: string, modifier: string, row: number, col: number], unknown>("neovim:mouse:send"),
    uiAttach: workspaceRequest<[width: number, height: number, options: ISetting["options"]]>("neovim:ui:attach"),
    optionSet: workspaceRequest<[name: string, value: boolean], unknown>("neovim:option:set"),
    windowMove: workspaceRequest<[gid: number, x: number, y: number]>("neovim:window:move"),
    gridActivate: workspaceRequest<[gid: number, revision: number]>("neovim:grid:activate"),
    gridResize: workspaceRequest<[gid: number, width: number, height: number]>("neovim:grid:resize"),
  },
  internal: {
    commandForward: internal<[command: string], unknown>("neovim:command:forward"),
    luaForward: internal<LuaFunction, unknown>("neovim:lua:forward"),
    cwdSync: workspaceInternal<[cwd: string]>("neovim:cwd:sync"),
    luaCall: workspaceInternal<LuaFunction, unknown>("neovim:lua:call"),
    luaLoad: workspaceInternal<[file: string]>("neovim:lua:load"),
  },
  notice: {
    cwdChanged: workspaceNotice<[cwd: string]>("neovim:cwd:changed"),
    highlightChanged: workspaceNotice<[highlights: { id: string; ui: boolean; hl: IHighlight }[]]>("neovim:highlight:changed"),
    windowUpdated: workspaceNotice<[windows: IWindow[]]>("neovim:window:updated"),
    gridCleared: workspaceNoticeWithId("neovim:grid:cleared"),
    gridFlushed: workspaceNoticeWithId<[flush: { cells: ICell[]; scroll?: IScroll }[]]>("neovim:grid:flushed"),
    cursorMoved: workspaceNotice<[cursor: { x: number; y: number; width: number; zIndex: number }]>("neovim:cursor:moved"),
    modeChanged: workspaceNotice<[mode?: IMode]>("neovim:mode:changed"),
    tablineUpdated: workspaceNotice<[tabs: ITab[], buffers: IBuffer[]]>("neovim:tabline:updated"),
    optionChanged: workspaceNotice<[options: ISetting["options"]]>("neovim:option:changed"),
    busyChanged: workspaceNotice<[busy: boolean]>("neovim:busy:changed"),
    menuUpdated: workspaceNotice<[menus: IMenu[]]>("neovim:menu:updated"),
    cmdlineShown: workspaceNotice<[content: string[][], position: number, prompt: string, indent: number]>("neovim:cmdline:shown"),
    cmdlineCursorMoved: workspaceNotice<[position: number]>("neovim:cmdline-cursor:moved"),
    cmdlineSpecialShown: workspaceNotice<[character: string, shift: boolean]>("neovim:cmdline-special:shown"),
    cmdlineBlockShown: workspaceNotice<[lines: string[][][]]>("neovim:cmdline-block:shown"),
    cmdlineBlockHidden: workspaceNotice("neovim:cmdline-block:hidden"),
    popupmenuShown: workspaceNotice<[popupmenu: Popupmenu]>("neovim:popupmenu:shown"),
    popupmenuSelected: workspaceNotice<[selected: number]>("neovim:popupmenu:selected"),
    popupmenuHidden: workspaceNotice("neovim:popupmenu:hidden"),
    messageShown: workspaceNotice<[messages: IMessage[]]>("neovim:message:shown"),
    messageHistoryAdded: workspaceNotice<[messages: IMessage[], replace: boolean]>("neovim:message-history:added"),
    messageModeChanged: workspaceNotice<[message: IMessage]>("neovim:message-mode:changed"),
    messageCommandChanged: workspaceNotice<[message: IMessage]>("neovim:message-command:changed"),
    messageRulerChanged: workspaceNotice<[message: IMessage]>("neovim:message-ruler:changed"),
  },
  local: {
    dragChanged: workspaceLocal<[drag: "" | number]>("neovim:drag:changed"),
  },
  // Sent by lua/*.lua with rpcnotify, or rpcrequest for the clipboard paste.
  lua: {
    clipboard: lua<[lines: string[], type: "v" | "V" | "b"]>("envim_clipboard"),
    backgroundSet: lua<[theme?: "dark" | "light"]>("envim_setbackground"),
    urlOpen: lua<[url?: string]>("envim_openurl"),
    acpStdout: lua<[data: string]>("envim_acp_stdout"),
    acpExited: lua<[code: number]>("envim_acp_exited"),
    acpError: lua<[message: string]>("envim_acp_error"),
    acpFileAdd: lua<[file: string]>("envim_acp_file_add"),
    acpTerminalOutput: lua<[data: { terminalId: string; output: string }]>("envim_acp_terminal_output"),
    acpTerminalExit: lua<[data: { terminalId: string; exitCode: number }]>("envim_acp_terminal_exit"),
    mcpOpen: lua<[connectionId: string]>("envim_mcp_open"),
    mcpData: lua<[connectionId: string, data: string]>("envim_mcp_data"),
    mcpClose: lua<[connectionId: string]>("envim_mcp_close"),
  },
};
