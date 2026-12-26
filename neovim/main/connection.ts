import { readFileSync } from "fs";
import { Readable, Writable } from "stream";
import { spawn } from "child_process";
import { createConnection } from "net";
import Docker from "dockerode";
import { Client as SSHClient } from "ssh2";
import { NeovimClient } from "neovim";

import { appEvents } from "envim/shared/common/events";
import { presetKey, presetLabels } from "envim/shared/common/connectionuri";
import { ISetting } from "envim/shared/common/setting";
import { IFormRequest } from "envim/shared/common/schema";

import { Emit } from "envim/shared/main/emit";
import { Setting } from "envim/shared/main/setting";
import { appState } from "envim/shared/main/state";
import { Workspace } from "envim/neovim/main/workspace";

export class Connection {
  private static workspaces: Workspace[] = [];
  private static current?: Workspace;

  private static attach(reader: Readable, writer: Writable) {
    const nvim = new NeovimClient;

    nvim.attach({ reader, writer });
    nvim.setClientInfo("Envim", { major: 0, minor: 0, patch: 1, prerelease: "dev" }, "ui", {}, {});
    nvim.on("disconnect", () => Connection.disconnect(nvim));
    nvim.channelId.then(id => nvim.setVar("envim_id", id));

    return nvim;
  }

  private static command(command: string, callback: (nvim: NeovimClient) => void) {
    try {
      const child = spawn(command || "nvim", ["--embed"]);

      child.once("error", () => Connection.error("command", command));
      callback(Connection.attach(child.stdout, child.stdin));
    } catch (e) {
      Connection.error("command", command);
    }
  }

  private static network(address: string, callback: (nvim: NeovimClient) => void) {
    try {
      const [port, host] = address.split(":").reverse();
      const socket = createConnection({ port: +port, host });

      socket.on("error", () => socket.connecting && Connection.error("address", address));
      socket.setNoDelay();
      callback(Connection.attach(socket, socket));
    } catch (e) {
      Connection.error("address", address);
    }
  }

  private static docker(id: string, callback: (nvim: NeovimClient) => void) {
    const docker = new Docker;
    const container = docker.getContainer(id);

    container.inspect(async (err, info) => {
      if (err) return Connection.error("docker", id);

      try {
        info?.State.Running || (await container.start());
      } catch (e) {
        return Connection.error("docker", id);
      }

      container.exec({ Cmd: ["nvim", "--embed"], AttachStdin: true, AttachStdout: true }, (e, exec) => {
        if (e) return Connection.error("docker", id);
        if (!exec) return Connection.error("docker", id);

        exec.start({ hijack: true, stdin: true, Tty: true }, (e, stream) => {
          if (e) return Connection.error("docker", id);
          if (!stream) return Connection.error("docker", id);

          callback(Connection.attach(stream, stream));
        });
      });
    });
  }

  private static ssh(uri: string, callback: (nvim: NeovimClient) => void) {
    const { protocol, hostname, port, username, password, searchParams } = new URL(uri);
    const ssh = new SSHClient;

    protocol === "ssh:" && ssh
      .on("ready", () => {
        ssh.exec("nvim --embed", {}, (e, stream) => {
          if (e) return Connection.error("ssh", uri);

          callback(Connection.attach(stream, stream));
          stream.on("exit", ssh.end);
        });
      })
      .on("error", () => Connection.error("ssh", uri))
      .connect({
        host: hostname,
        port: +(port || 22),
        username,
        password,
        privateKey: searchParams.has("key") ? readFileSync(searchParams.get("key") || "") : "",
        passphrase: searchParams.get("pass") || "",
        readyTimeout: 5000,
      });
  }

  static error(type: string, path: string) {
    const key = presetKey(type, path);
    const presets = Setting.get()?.presets;
    if (!presets?.[key]) return;

    Emit.send(appEvents.notice.formRequested, {
      title: " Connection error", message: `Could not connect to "${presetLabels(Object.keys(presets))[key]}".\nDelete preset?`,
      actions: [{ action: "delete", name: "Delete", color: "red", font: "", submit: true }],
      reply: { event: appEvents.request.presetReply, via: "send", args: [type, path] },
    } satisfies IFormRequest);
  }

  static connect(setting: ISetting, bookmark: string) {
    const next = Connection.workspaces.find(workspace => workspace.bookmark === bookmark || !workspace.bookmark);
    const attach = (nvim: NeovimClient) => {
      const workspace = next || new Workspace(nvim, bookmark);

      workspace.bookmark = bookmark;
      Connection.current = workspace;
      Connection.workspaces = [ ...Connection.workspaces.filter(w => w !== workspace), workspace ];
      Connection.emitWorkspace(setting);
      Emit.share(appEvents.internal.themeSync);
    };

    if (next) return attach(next.nvim);

    switch (setting.type) {
      case "command": return Connection.command(setting.path, attach);
      case "address": return Connection.network(setting.path, attach);
      case "docker": return Connection.docker(setting.path, attach);
      case "ssh": return Connection.ssh(setting.path, attach);
    }
  }

  static disconnect(nvim?: NeovimClient) {
    const workspace = nvim ? Connection.workspaces.find(workspace => workspace.nvim === nvim) : Connection.current;

    workspace && workspace.dispose();

    Connection.workspaces = Connection.workspaces.filter(w => w !== workspace);
    Connection.current = Connection.current === workspace ? Connection.workspaces[Connection.workspaces.length - 1] : Connection.current;
    Connection.emitWorkspace();
  }

  private static async emitWorkspace(setting: ISetting = Setting.get()) {
    const current = Connection.current

    if (current) {
      Setting.set({ ...setting, bookmarks: setting.bookmarks.map(item => ({ ...item, selected: item.path === current.bookmark })) });
      Emit.send(appEvents.notice.settingChanged, Setting.get());
    }
    appState.update(state => ({
      ...state, workspaceId: current?.id || "",
      workspaces: Connection.workspaces.map(({ id, bookmark: path }) => ({ ...state.workspaces.find(workspace => workspace.id === id), id, path })),
    }));
    current?.bookmark && await current.nvim.command(`cd ${current.bookmark}`);
  }

  static active() {
    return Connection.current;
  }
}
