import { NeovimClient } from "neovim";
import { UiAttachOptions } from "neovim/lib/api/Neovim";
import { randomUUID } from "crypto";
import { readFile } from "fs/promises";
import { join } from "path";

import { neovimEvents } from "envim/shared/common/events";
import { Setting } from "envim/shared/main/setting";
import { Emit, WorkspaceEmit } from "envim/shared/main/emit";
import { Acp } from "envim/acp/main/agent";
import { NeovimRpc } from "envim/neovim/main/rpc";
import { Autocmd } from "envim/neovim/main/autocmd";
import { Clipboard } from "envim/neovim/main/clipboard";
import { LuaFunctions } from "envim/neovim/main/luafunctions";
import { Grids } from "envim/neovim/main/grids";
import { Messages } from "envim/neovim/main/messages";
import { Highlights } from "envim/neovim/main/highlights";
import { browserScopes } from "envim/browser/main/tools/scopes";
import { McpGateway } from "envim/mcp/main/gateway";

export class Workspace {
  public readonly id = randomUUID();
  public readonly emit: WorkspaceEmit;
  public readonly highlights: Highlights;
  public readonly grids: Grids;
  public readonly messages: Messages;
  public readonly acp: Acp;
  public readonly autocmd: Autocmd;
  public readonly clipboard: Clipboard;
  public readonly luaFunctions: LuaFunctions;
  public readonly mcpGateway: McpGateway;
  public readonly rpc: NeovimRpc;
  public cwd = "";
  private disposed = false;

  constructor(
    public readonly nvim: NeovimClient,
    public bookmark: string,
  ) {
    const emit = new WorkspaceEmit(this.id);

    emit.on(neovimEvents.request.apiCall, this.onNeovimApiCall);
    emit.on(neovimEvents.request.commandRun, this.onNeovimCommandRun);
    emit.on(neovimEvents.internal.cwdSync, this.onNeovimCwdSync);
    emit.on(neovimEvents.request.functionCall, this.onNeovimFunctionCall);
    emit.on(neovimEvents.request.inputSend, this.onNeovimInputSend);
    emit.on(neovimEvents.internal.luaCall, this.onNeovimLuaCall);
    emit.on(neovimEvents.internal.luaLoad, this.onNeovimLuaLoad);
    emit.on(neovimEvents.request.mouseSend, this.onNeovimMouseSend);
    emit.on(neovimEvents.request.uiAttach, this.onNeovimUiAttach);
    emit.on(neovimEvents.request.optionSet, this.onNeovimOptionSet);
    emit.on(neovimEvents.request.windowMove, this.onNeovimWindowMove);
    emit.on(neovimEvents.request.gridActivate, this.onNeovimGridActivate);
    emit.on(neovimEvents.request.gridResize, this.onNeovimGridResize);

    this.emit = emit;
    this.messages = new Messages(this);
    this.rpc = new NeovimRpc(this);
    this.autocmd = new Autocmd(this);
    this.clipboard = new Clipboard(this);
    this.luaFunctions = new LuaFunctions(this);
    this.highlights = new Highlights();
    this.grids = new Grids(this);
    this.acp = new Acp(this);
    this.mcpGateway = new McpGateway(this);
  }

  private onNeovimApiCall = (fname: string, args: any[]) => {
    return this.nvim.request(fname, args);
  }

  private onNeovimCommandRun = (command: string) => {
    return this.nvim.command(command);
  }

  private onNeovimCwdSync = (cwd: string) => {
    const setting = Setting.get();
    const selected = setting?.bookmarks.findLast(({ path }) => cwd === path || cwd.indexOf(`${path}/`) === 0);

    this.cwd = cwd;

    if (selected && selected.path !== this.bookmark) Emit.share(neovimEvents.request.connectionOpen, setting, selected.path);
  }

  private onNeovimFunctionCall = (name: string, args: any[] = []) => {
    return this.nvim.request("nvim_call_function", [name, args]);
  }

  private onNeovimLuaCall = (name: string, args: unknown[] = []) => {
    return this.nvim.request("nvim_exec_lua", [`return ${name}(...)`, args]);
  }

  private onNeovimInputSend = (input: string, windowId?: number, tabId?: number) => {
    if (this.disposed) return "normal" as const;
    if (windowId !== undefined) return this.onNormalAction(input, windowId, tabId);
    return this.nvim.input(input);
  }

  // Check and act in a single Neovim turn. Tab numbers and buffer names can
  // change between redraws.
  private onNormalAction = async (key: string, windowId: number, tabId?: number) => {
    if (![":", "/", "n", "N", "q", "select"].includes(key)) return "normal" as const;
    const target = tabId ?? windowId;
    if (!Number.isSafeInteger(target) || target <= 0) return "normal" as const;
    if (tabId !== undefined && key !== "q" && key !== "select") return "normal" as const;
    const result = await this.nvim.request("nvim_exec_lua", [`
      local key, target, heading = ...
      local api = vim.api
      local mode = api.nvim_get_mode().mode
      -- Closing another tab could prompt or run an autocmd during cmdline input.
      if mode:sub(1, 1) == "c" then return "normal" end
      if not heading and not api.nvim_win_is_valid(target) then return "normal" end
      local tab = heading and target or api.nvim_win_get_tabpage(target)
      if not api.nvim_tabpage_is_valid(tab) then return "normal" end
      if key == "select" then
        api.nvim_set_current_tabpage(tab)
        return "normal"
      end
      if key == "q" then
        if #api.nvim_list_tabpages() > 1 then
          vim.cmd("confirm tabclose " .. api.nvim_tabpage_get_number(tab))
        end
        return "normal"
      end
      api.nvim_set_current_win(target)
      if api.nvim_get_current_win() ~= target then return "normal" end
      local prefix = mode == "n" and "" or string.char(27)
      api.nvim_feedkeys(prefix .. key, "ni", false)
      return "editor"
    `, [key, target, tabId !== undefined]]);
    return !this.disposed && result === "editor" ? "editor" as const : "normal" as const;
  }

  private onNeovimLuaLoad = (path: string) => {
    readFile(join(__dirname, "../../lua", path), { encoding: "utf8" }).then(file => {
      this.nvim.lua(file);
    });
  }

  private onNeovimMouseSend = (gid: number, button: string, action: string, modifier: string, row: number, col: number) => {
    return this.nvim.inputMouse(button, action, modifier, gid, row, col);
  }

  private onNeovimUiAttach = async (width: number, height: number, options: UiAttachOptions) => {
    await this.nvim.uiAttach(width, height, { ...{ ext_linegrid: true }, ...options });
  }

  private onNeovimOptionSet = (name: string, value: boolean) => {
    return this.nvim.uiSetOption(name, value);
  }

  private onNeovimWindowMove = (gid: number, x: number, y: number) => {
    this.grids.get(gid).setInfo({ x, y });
    this.grids.setStatus(gid, "show", true);
    this.grids.flush();
  }

  private onNeovimGridActivate = (gid: number, revision: number) => {
    this.grids.onReady(gid, revision);
  }

  private onNeovimGridResize = (gid: number, width: number, height: number) => {
    gid
      ? this.nvim.uiTryResizeGrid(gid, width, height).catch(() => this.grids.setStatus(gid, "delete", true))
      : this.nvim.uiTryResize(width, height);
  }

  dispose() {
    this.disposed = true;
    this.emit.dispose();
    browserScopes.release(this.id);
    this.mcpGateway.dispose();
  }
}
