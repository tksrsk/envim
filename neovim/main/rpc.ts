import { Response } from "neovim/lib/host";
import { Tabpage, Buffer, Window } from "neovim/lib/api";

import { acpEvents, appEvents, browserEvents, neovimEvents, withId, type IEvent, type IEventArgs } from "envim/shared/common/events";
import { ITab, IBuffer, IMode, IMenu } from "envim/shared/common/types/neovim";
import { ISetting } from "envim/shared/common/setting";
import { INotification } from "envim/shared/common/types/app";

import { Emit } from "envim/shared/main/emit";
import type { Workspace } from "envim/neovim/main/workspace";

export class NeovimRpc {
  private modes: IMode[] = [];
  private readonly receivers = new Map<string, (...args: any[]) => unknown>();

  constructor(private readonly workspace: Workspace) {
    this.receiveAll();
    this.workspace.nvim.on("request", this.onRequest);
    this.workspace.nvim.on("notification", this.onNotification);
    this.menu();
  }

  private onRequest = (method: string, _: any, res: Response) => {
    switch (method) {
      case neovimEvents.lua.clipboard: return this.workspace.clipboard.paste(res);
    }

    return;
  }

  private onNotification = (method: string, args: any) => {
    return method === "redraw" ? this.redraw(args) : this.receivers.get(method)?.(...args);
  }

  private receive<E extends IEvent<"lua">>(event: E, callback: (...args: IEventArgs<E>) => unknown) {
    this.receivers.set(event, callback as (...args: any[]) => unknown);
  }

  private receiveAll() {
    const { workspace } = this;
    const { emit } = workspace;

    this.receive(neovimEvents.lua.clipboard, (lines, type) => workspace.clipboard.copy(lines, type));
    this.receive(neovimEvents.lua.backgroundSet, theme => Emit.share(appEvents.request.themeSet, theme));
    this.receive(neovimEvents.lua.urlOpen, url => url !== undefined && this.openUrl(url));
    this.receive(neovimEvents.lua.acpStdout, data => emit.share(acpEvents.internal.stdoutReceived, data));
    this.receive(neovimEvents.lua.acpExited, code => emit.share(acpEvents.internal.agentExited, code));
    this.receive(neovimEvents.lua.acpError, message => workspace.acp.notify("error", message));
    this.receive(neovimEvents.lua.acpFileAdd, file => emit.send(acpEvents.notice.fileAdded, file));
    this.receive(neovimEvents.lua.acpTerminalOutput, data => emit.share(acpEvents.internal.terminalReceived, data));
    this.receive(neovimEvents.lua.acpTerminalExit, data => emit.share(acpEvents.internal.terminalExited, data));
    this.receive(neovimEvents.lua.mcpOpen, id => workspace.mcpGateway.onOpen(id));
    this.receive(neovimEvents.lua.mcpData, (id, data) => workspace.mcpGateway.onData(id, data));
    this.receive(neovimEvents.lua.mcpClose, id => workspace.mcpGateway.onClose(id));
  }

  private async openUrl(src: string) {
    const text = src.trim();
    if (text && !/^(?:https?:\/\/|file:\/\/|about:|data:)/i.test(text)) {
      const opened = await this.workspace.emit.share(neovimEvents.internal.luaCall, "envim_open_file", [text]);
      if (opened) return;
    }

    return Emit.share(browserEvents.request.tabOpen, text);
  }

  private redraw(redraw: any[][]) {
    redraw.forEach(r => {
      const name = r.shift();
      switch (name) {
        /** ext_linegrid **/
        case "grid_resize":
          r.forEach(r => this.gridResize(r[0], r[1], r[2]));
        break;
        case "default_colors_set":
          r.forEach(r => this.defaultColorsSet(r[0], r[1], r[2]));
        break;
        case "hl_attr_define":
          this.hlAttrDefine(r);
        break;
        case "grid_line":
          r.forEach(r => this.gridLine(r[0], r[1], r[2], r[3]));
        break;
        case "grid_clear":
          r.forEach(r => this.gridClear(r[0]));
        break;
        case "grid_destroy":
          r.forEach(r => this.gridDestroy(r[0]));
        break;
        case "grid_cursor_goto":
          r.forEach(r => this.gridCursorGoto(r[0], r[1], r[2]));
        break;
        case "grid_scroll":
          r.forEach(r => this.gridScroll(r[0], r[1], r[2], r[3], r[4], r[5], r[6]));
        break;

        /** ext_multigrid **/
        case "win_pos":
          r.forEach(r => this.winPos(r[0], r[1], r[2], r[3], r[4], r[5], true, 3, "normal"));
        break;
        case "win_float_pos":
          r.forEach(r => this.winFloatPos(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10]));
        break;
        case "win_external_pos":
          r.forEach(r => this.winExternalPos(r[0], r[1]));
        break;
        case "msg_set_pos":
          r.forEach(r => this.msgSetPos(r[0], r[1]));
        break;
        case "win_hide":
          r.forEach(r => this.winHide(r[0]));
        break;
        case "win_close":
          r.forEach(r => this.winClose(r[0]));
        break;

        /** ext_tabline **/
        case "tabline_update":
          r.forEach(r => this.tablineUpdate(r[0], r[1], r[2], r[3]));
        break;

        /** ext_cmdline **/
        case "cmdline_show":
          r.forEach(r => this.cmdlineShow(r[0], r[1], r[2] || r[3], r[4]));
        break;
        case "cmdline_pos":
          r.forEach(r => this.cmdlinePos(r[0]));
        break;
        case "cmdline_special_char":
          r.forEach(r => this.cmdlineSpecialChar(r[0], r[1]));
        break;
        case "cmdline_hide":
          this.cmdlineShow([], 0, "", 0);
        break;
        case "cmdline_block_show":
          r.forEach(r => this.cmdlineBlockShow(r[0]));
        break;
        case "cmdline_block_append":
          r.forEach(r => this.cmdlineBlockAppend(r[0]));
        break;
        case "cmdline_block_hide":
          this.cmdlineBlockHide();
        break;

        /** ext_popupmenu **/
        case "popupmenu_show":
          r.forEach(r => this.popupmenuShow(r[0], r[1], r[2], r[3], r[4]));
        break;
        case "popupmenu_select":
          r.forEach(r => this.popupmenuSelect(r[0]));
        break;
        case "popupmenu_hide":
          this.popupmenuHide();
        break;

        /** ext_messages **/
        case "msg_show":
          r.forEach(r => this.workspace.messages.show(r[0], r[1], r[2], r[3], r[4], r[5], r[6]));
        break;
        case "msg_showmode":
          r.forEach(r => this.workspace.messages.status("mode", r[0]));
        break;
        case "msg_showcmd":
          r.forEach(r => this.workspace.messages.status("command", r[0]));
        break;
        case "msg_ruler":
          r.forEach(r => this.workspace.messages.status("ruler", r[0]));
        break;
        case "msg_clear":
          this.workspace.messages.clear();
        break;
        case "msg_history_show":
          r.forEach(r => this.workspace.messages.showHistory(r[0]));
        break;

        /** default **/
        case "chdir":
          r.forEach(r => this.chdir(r[0]));
        break;
        case "mode_info_set":
          r.forEach(r => this.modeInfoSet(r[1]));
        break;
        case "mode_change":
          r.forEach(r => this.modeChange(r[1]));
        break;
        case "option_set":
          this.optionsSet(r);
        break;
        case "busy_start":
          this.busy(true);
        break;
        case "busy_stop":
          this.busy(false);
        break;
        case "update_menu":
          this.menu();
        break;
        case "flush":
          this.flush();
        break;
      }
    });
  }

  private gridResize(gid: number, width: number, height: number) {
    this.workspace.grids.get(gid).resize(width, height);
    this.workspace.grids.setStatus(gid, "show", true);
  }

  private defaultColorsSet(foreground: number, background: number, special: number) {
    foreground = foreground >= 0 ? foreground : 0xffffff;
    background = background >= 0 ? background : 0x000000;
    special = special >= 0 ? special : foreground;

    this.workspace.highlights.set("0", { foreground, background, special }, true);
    this.workspace.grids.refresh();
    this.workspace.emit.update(neovimEvents.notice.highlightChanged, false, [{id: "0", ui: true, hl: { foreground, background, special }}]);
  }

  private hlAttrDefine(highlights: any[]) {
    highlights = highlights.map(([id, hl, _, info]) => {
      const ui = info.some((info: { kind: string }) => info.kind === "ui");

      return { id, ui, hl };
    }).filter(({ id, hl, ui }) => this.workspace.highlights.set(id, hl, ui));
    this.workspace.emit.update(neovimEvents.notice.highlightChanged, false, highlights);
  }

  private gridLine(gid: number, row: number, col: number, cells: string[][]) {
    let i = 0;
    cells.forEach(cell => {
      const repeat = cell.length >= 3 ? +cell[2] : 1;
      for (let j = 0; j < repeat; j++) {
        this.workspace.grids.get(gid).setCell(row, col + i++, cell[0], cell.length > 1 ? cell[1] : "-1");
      }
    });
  }

  private gridClear(gid: number) {
    const { width, height } = this.workspace.grids.get(gid).getInfo();

    this.workspace.grids.get(gid).resize(width, height, true);
    this.workspace.emit.send(withId(neovimEvents.notice.gridCleared, gid));
  }

  private gridDestroy(gid: number) {
    this.workspace.grids.setStatus(gid, "delete", false);
  }

  private gridCursorGoto(gid: number, row: number, col: number) {
    this.workspace.grids.cursor(gid, row, col);
  }

  private gridScroll(gid: number, top: number, bottom: number, left: number, right: number, rows: number, cols: number) {
    this.workspace.grids.get(gid).setScroll(top, bottom, left, right, rows, cols);
  }

  private winPos(gid: number, win: Window | null, row: number, col: number, width: number, height: number, focusable: boolean, zIndex: number, type: "normal" | "floating" | "external") {
    const winsize = this.workspace.grids.get().getInfo();
    const current = this.workspace.grids.get(gid);
    const winid = win ? win.id : 0;
    const overwidth = Math.max(0, col + width - winsize.width);
    const overheight = Math.max(0, row + height - winsize.height);

    col = Math.min(winsize.width - 1, Math.max(0, col - overwidth));
    row = Math.min(winsize.height - 1, Math.max(0, row - overheight));
    zIndex = gid === 1 ? 1 : zIndex;

    const update = current.setInfo({ winid, x: col, y: row, width, height, zIndex, focusable, type });
    this.workspace.grids.setStatus(gid, "show", update);
  }

  private winFloatPos(gid: number, win: Window, anchor: string, pgid: number, row: number, col: number, focusable: boolean, zIndex: number, compIndex?: number, screenRow?: number, screenCol?: number) {
    const current = this.workspace.grids.get(gid).getInfo();
    const parent = this.workspace.grids.get(pgid).getInfo();
    const index = compIndex ? compIndex : zIndex;

    row = screenRow !== undefined ? screenRow : parent.y + (anchor[0] === "N" ? row : row - current.height);
    col = screenCol !== undefined ? screenCol : parent.x + (anchor[1] === "W" ? col : col - current.width);

    this.winPos(gid, win, row, col, current.width, current.height, focusable, Math.max(index, parent.zIndex + 4), "floating");
    this.workspace.grids.setLayer(gid, zIndex);
  }

  private async winExternalPos(gid: number, win: Window) {
    if (!await win.valid) return;

    const nvim = this.workspace.nvim;
    const { x, y } = this.workspace.grids.get(gid).getInfo();
    const width = await win.width;
    const height = await win.height;

    if (this.workspace.nvim === nvim) {
      this.winPos(gid, win, y, x, width, height, true, 10000, "external");
      this.workspace.grids.flush();
    }
  }

  private msgSetPos(gid: number, row: number) {
    const winsize = this.workspace.grids.get().getInfo();
    const width = winsize.width;
    const height = winsize.height - row;

    this.winPos(gid, null, row, 0, width, height, false, 50, "floating");
  }

  private winHide(gid: number) {
    this.workspace.grids.setStatus(gid, "hide", false);
  }

  private winClose(gid: number) {
    this.workspace.grids.setStatus(gid, "delete", false);
  }

  private async tablineUpdate(ctab: Tabpage, tabs: { tab: Tabpage, name: string }[], cbuf: Buffer, bufs: { buffer: Buffer, name: string }[]) {
    const next: { tabs: ITab[]; bufs: IBuffer[] } = { tabs: [], bufs: [] };

    for (let i = 0; i < tabs.length; i++) {
      const { tab, name } = tabs[i];
      const buffer = await tab.window.buffer.catch(() => null);

      if (buffer?.data && tab.data) {
        const active = ctab.data === tab.data;

        next.tabs.push({ tabId: +tab.data, name: decodeURIComponent(name), buffer: +buffer.data, active });
      }
    }

    for (let i = 0; i < bufs.length; i++) {
      const { buffer, name } = bufs[i];
      const active = cbuf.data === buffer.data;

      buffer.data && next.bufs.push({ name, buffer: +buffer.data, active });
    }

    this.workspace.emit.update(neovimEvents.notice.tablineUpdated, true, next.tabs, next.bufs);
  }

  private cmdlineShow(content: string[][], pos: number, prompt: string, indent: number) {
    prompt && Emit.send(appEvents.notice.notificationAdded, this.workspace.id, { source: "neovim", name: "Neovim", kind: "waiting", detail: prompt } satisfies INotification);
    this.workspace.emit.update(neovimEvents.notice.cmdlineShown, true, content, pos, prompt, indent);
  }

  private cmdlinePos(pos: number) {
    this.workspace.emit.update(neovimEvents.notice.cmdlineCursorMoved, true, pos);
  }

  private cmdlineSpecialChar(c: string, shift: boolean) {
    this.workspace.emit.send(neovimEvents.notice.cmdlineSpecialShown, c, shift);
  }

  private cmdlineBlockShow(lines: string[][][]) {
    this.workspace.emit.update(neovimEvents.notice.cmdlineBlockShown, true, lines);
  }

  private cmdlineBlockAppend(line: string[][]) {
    this.workspace.emit.update(neovimEvents.notice.cmdlineBlockShown, true, [line]);
  }

  private cmdlineBlockHide() {
    this.workspace.emit.update(neovimEvents.notice.cmdlineBlockHidden, true);
  }

  private popupmenuShow(items: string[][], selected: number, row: number, col: number, gid: number) {
    const parent = this.workspace.grids.get().getInfo();
    const current = gid === -1 ? { y: 1, x: parent.width * 0.1 + 3, zIndex: 20 } : this.workspace.grids.get(gid).getInfo();
    const [ x, y ] = [ col + current.x, row + current.y ];
    const height = Math.min(Math.max(y, parent.height - y - 1), items.length);
    const zIndex = current.zIndex + 1;

    row = y + height >= parent.height ? y - height : y + 1;
    col = Math.min(x, parent.width - 10);

    this.workspace.emit.send(neovimEvents.notice.popupmenuShown, {
      items: items.map(([ word, kind, menu ]) => ({ word, kind, menu })),
      selected,
      start: 0,
      row,
      col,
      height,
      zIndex,
    });
  }

  private popupmenuSelect(selected: number) {
    this.workspace.emit.send(neovimEvents.notice.popupmenuSelected, selected);
  }

  private popupmenuHide() {
    this.workspace.emit.send(neovimEvents.notice.popupmenuHidden);
  }

  private chdir(cwd: string) {
    this.workspace.emit.share(neovimEvents.internal.cwdSync, cwd);
    this.workspace.emit.update(neovimEvents.notice.cwdChanged, false, cwd);
  }

  private modeInfoSet(modes: IMode[]) {
    this.modes = modes;
  }

  private modeChange(index: number) {
    this.workspace.grids.setMode(this.modes[index]);
  }

  private optionsSet(options: [string, boolean][]) {
    this.workspace.emit.send(neovimEvents.notice.optionChanged, options.reduce((obj: ISetting["options"], [name, value]) => {
      obj[name] = value;
      return obj;
    }, {}));
  }

  private busy(busy: boolean) {
    this.workspace.emit.update(neovimEvents.notice.busyChanged, true, busy);
  }

  private async menu() {
    const menus: IMenu[] = await this.workspace.nvim.call("menu_get", [""]);

    this.workspace.emit.send(neovimEvents.notice.menuUpdated, menus.filter(({ name }) => !name.match(/^(PopUp)|\]/)));
  }

  private flush() {
    this.workspace.messages.flush();
    this.workspace.grids.flush();
  }
}
