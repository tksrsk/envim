import { neovimEvents } from "envim/shared/common/events";
import type { Workspace } from "envim/neovim/main/workspace";

export class LuaFunctions {
  constructor(private readonly workspace: Workspace) {
    this.workspace.emit.share(neovimEvents.internal.luaLoad, "function.lua");
  }
}
